import re
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP
from random import choices

from services.actions import ActionError
from services.flights import MAX_FLIGHT_DISTANCE_KM, MIN_FLIGHT_DISTANCE_KM, airport_locked, flight_estimate
from services.restrictions import read_airport_access


OFFER_LIMIT = 3
OFFER_VALIDITY = 120
CENT = Decimal("0.01")
OFFER_SCOPE = """
    d.game_id = %s AND d.origin_ident = %s AND d.plane_id = %s
    AND d.status = 'offered' AND d.offered_at_game_time > %s
    AND d.offered_at_game_time <= %s
"""


def offer_scope(game):
    now = game["game_time"]
    return game["id"], game["location"], game["plane_id"], now - OFFER_VALIDITY, now


def count_offers(cursor, game):
    cursor.execute(f"SELECT COUNT(*) AS count FROM delivery d WHERE {OFFER_SCOPE}", offer_scope(game))
    return cursor.fetchone()["count"]


def read_cargo(cursor, plane_id):
    """Read ordinary inventory and the active manifest without copying cargo."""
    cursor.execute("""
        SELECT i.name, i.weight_kg, i.cargo_size, pi.quantity, 'inventory' AS source
        FROM plane_inventory pi JOIN item i ON i.id = pi.item_id
        WHERE pi.plane_id = %s
        UNION ALL
        SELECT i.name, i.weight_kg, i.cargo_size, di.quantity, 'delivery' AS source
        FROM delivery d JOIN delivery_item di ON di.delivery_id = d.id
        JOIN item i ON i.id = di.item_id
        WHERE d.plane_id = %s AND d.status = 'active'
        ORDER BY source, name
    """, (plane_id, plane_id))
    return [
        {**row, "weight_kg": float(row["weight_kg"])}
        for row in cursor.fetchall()
    ]


def occupied_cargo_slots(cargo):
    return sum(row["cargo_size"] * row["quantity"] for row in cargo)


def remaining_cargo_capacity(cursor, plane):
    return max(0, plane["cargo_capacity"] - occupied_cargo_slots(read_cargo(cursor, plane["id"])))


def refresh_offers(cursor, game_id):
    """Run within the game creation or command transaction, with exclusive game access."""
    cursor.execute("SELECT id, location, status, game_time, money FROM game WHERE id = %s", (game_id,))
    game = cursor.fetchone()
    cursor.execute("SELECT * FROM plane WHERE game_id = %s FOR UPDATE", (game_id,))
    plane = cursor.fetchone()
    cursor.execute("SELECT id FROM delivery WHERE game_id = %s AND status = 'active' LIMIT 1", (game_id,))
    can_offer = (
        cursor.fetchone() is None and game["status"] == "active" and plane is not None
        and plane["status"] == "active" and plane["condition_pct"] > 0 and plane["speed_kmh"] > 0
    )
    cursor.execute("""
        UPDATE delivery SET status = 'expired'
        WHERE game_id = %s AND status = 'offered'
          AND (origin_ident <> %s OR plane_id <> %s OR offered_at_game_time <= %s OR %s)
    """, (game_id, game["location"], plane["id"] if plane else None,
          game["game_time"] - OFFER_VALIDITY, not can_offer))
    if not can_offer:
        return

    game["plane_id"] = plane["id"]
    cursor.execute(f"SELECT destination_ident FROM delivery d WHERE {OFFER_SCOPE}", offer_scope(game))
    open_offers = cursor.fetchall()
    if len(open_offers) >= OFFER_LIMIT:
        return

    cargo_capacity = remaining_cargo_capacity(cursor, plane)
    cursor.execute("""
        SELECT id, cargo_size, base_price, pool_weight FROM item
        WHERE active = 1 AND pool_weight > 0 AND cargo_size <= %s ORDER BY id
    """, (cargo_capacity,))
    items = cursor.fetchall()
    if not items:
        return
    cursor.execute("""
        SELECT a.ident, a.latitude_deg, a.longitude_deg, p.fuel_buy_price
        FROM airport a JOIN playable_airport p ON p.airport_ident = a.ident
        WHERE p.is_active = 1 AND a.latitude_deg BETWEEN -90 AND 90
          AND a.longitude_deg BETWEEN -180 AND 180
        ORDER BY a.ident
    """)
    airports = cursor.fetchall()
    origin = next((airport for airport in airports if airport["ident"] == game["location"]), None)
    if origin is None:
        return
    cursor.execute("SELECT COALESCE(MAX(sequence_no), 0) AS seq FROM airport_visit WHERE game_id = %s", (game_id,))
    visit_seq = cursor.fetchone()["seq"]
    access = read_airport_access(cursor, game_id)
    excluded = {origin["ident"], *(offer["destination_ident"] for offer in open_offers)}
    weights = [item["pool_weight"] for item in items]
    slots = OFFER_LIMIT - len(open_offers)

    for destination in airports:
        ident = destination["ident"]
        if ident in excluded or airport_locked(access.get(ident), game["game_time"], visit_seq):
            continue
        estimate = flight_estimate(origin, destination, plane)
        distance = estimate["distance_km"]
        if not MIN_FLIGHT_DISTANCE_KM <= distance <= MAX_FLIGHT_DISTANCE_KM or estimate["would_destroy"]:
            continue
        needed = max(0, Decimal(str(estimate["fuel_required"])) - plane["fuel"])
        litres = Decimal(needed).to_integral_value(rounding=ROUND_CEILING)
        cost = (litres * origin["fuel_buy_price"]).quantize(CENT, rounding=ROUND_HALF_UP)
        if plane["fuel"] + litres > plane["fuel_capacity"] or cost > game["money"]:
            continue
        reward = (250 + Decimal("1.5") * Decimal(str(distance))).quantize(CENT, rounding=ROUND_HALF_UP)
        item = choices(items, weights=weights)[0]
        cursor.execute("""
            INSERT INTO delivery (game_id, plane_id, origin_ident, destination_ident,
                reward_money, reward_reputation, time_limit, offered_at_game_time)
            VALUES (%s, %s, %s, %s, %s, 10, %s, %s)
        """, (game_id, plane["id"], origin["ident"], ident, reward,
              estimate["flight_minutes"] + 60, game["game_time"]))
        cursor.execute("""
            INSERT INTO delivery_item (delivery_id, item_id, quantity, unit_price)
            VALUES (%s, %s, 1, %s)
        """, (cursor.lastrowid, item["id"], item["base_price"]))
        slots -= 1
        if slots == 0:
            break


def accept_delivery(cursor, game, params):
    delivery_id = params.get("delivery_id")
    if (set(params) != {"delivery_id"} or not isinstance(delivery_id, str)
            or not re.fullmatch(r"[1-9][0-9]{0,19}", delivery_id) or int(delivery_id) > 2**64 - 1):
        raise ActionError("INVALID_INPUT", "A valid delivery_id is required.", 422)

    cursor.execute("SELECT * FROM plane WHERE game_id = %s FOR UPDATE", (game["id"],))
    plane = cursor.fetchone()
    if plane is None or plane["status"] != "active" or plane["condition_pct"] <= 0:
        raise ActionError("AIRCRAFT_UNAVAILABLE", "The aircraft is not available.")
    cursor.execute("SELECT id FROM delivery WHERE game_id = %s AND status = 'active' LIMIT 1", (game["id"],))
    if cursor.fetchone():
        raise ActionError("ACTIVE_DELIVERY_EXISTS", "You already have an active delivery.")

    scope = offer_scope({**game, "plane_id": plane["id"]})
    cursor.execute(f"SELECT d.time_limit FROM delivery d WHERE d.id = %s AND {OFFER_SCOPE} FOR UPDATE",
                   (delivery_id, *scope))
    offer = cursor.fetchone()
    if offer is None:
        raise ActionError("DELIVERY_UNAVAILABLE", "This delivery offer is no longer available.")
    cursor.execute("""
        SELECT SUM(di.quantity * i.cargo_size) AS size
        FROM delivery_item di JOIN item i ON i.id = di.item_id WHERE di.delivery_id = %s
    """, (delivery_id,))
    size = cursor.fetchone()["size"]
    if size is None or size > remaining_cargo_capacity(cursor, plane):
        raise ActionError("DELIVERY_CARGO_CAPACITY", "The aircraft cannot carry this manifest.")

    now = game["game_time"]
    deadline = now + offer["time_limit"]
    cursor.execute("""
        UPDATE delivery SET status = 'active', accepted_at_game_time = %s, deadline_game_time = %s
        WHERE id = %s
    """, (now, deadline, delivery_id))
    return {"delivery_id": delivery_id, "accepted_at_game_time": now, "deadline_game_time": deadline}
