import json
import re
import uuid
from decimal import Decimal, InvalidOperation, ROUND_FLOOR, ROUND_HALF_UP

import pymysql
from extensions import get_db
from flask import Blueprint, current_app, jsonify, request
from services.actions import (
    ActionError,
    action_request,
    previous_action,
    record_action,
    rollback_action,
    save_action,
)
from services.deliveries import (
    OFFER_SCOPE, OFFER_VALIDITY, accept_delivery, count_offers, offer_scope, refresh_offers,
    delivery_payment, occupied_cargo_slots, read_cargo, settle_deliveries,
)
from services.flights import fly, airport_locked, flight_estimate
from services.restrictions import read_airport_access
from services.visits import read_visit_history, read_last_departures
from services.upgrades import buy_upgrade, list_upgrades, read_wear_reduction
from utils.account_keygen import generate_and_hash_key, key_prefix, normalise_key, verify_key

games_bp = Blueprint("games", __name__)

STARTING_AIRPORT = "EFHK"
CREATE_GAME_LOCK = "plane-survival:create-game"
STARTING_MONEY = Decimal("1000.00")
STARTING_REPUTATION = 0
STARTER_AIRCRAFT_CODE = "starter-c172"
DEFAULT_GAME_NAME = "New game"
STARTER_AIRCRAFT = {
    "name": "Cessna 172",
    "manufacturer": "Cessna",
    "description": "Reliable single-engine starter aircraft.",
    "cargo_capacity": 15,
    "fuel_capacity": Decimal("180.00"),
    "speed_kmh": Decimal("220.00"),
    "fuel_burn_per_km": Decimal("0.1500"),
    "repair_cost_per_point": Decimal("20.00"),
    "maintenance_interval": 240,
    "upgrade_slots": 2,
}


def _session_state(cursor, game_id):
    cursor.execute(
        """
        SELECT g.id, g.name, g.location, g.money, g.cumulative_income, g.reputation, g.status,
               g.end_reason, g.game_time, g.state_version,
               a.name AS location_name,
               p.id AS plane_id, p.name AS aircraft_name, pm.code AS aircraft_model,
               pm.manufacturer AS aircraft_manufacturer,
               p.fuel, p.fuel_capacity, p.condition_pct, p.cargo_capacity,
               p.speed_kmh, p.fuel_burn_per_km, p.status AS plane_status,
               p.total_flight_time, p.total_distance_km,
               p.last_maintenance_game_time, p.last_maintenance_condition_pct,
               pm.repair_cost_per_point, pm.upgrade_slots, pm.maintenance_interval_game_time
        FROM game AS g
        JOIN airport AS a ON a.ident = g.location
        JOIN plane AS p ON p.game_id = g.id
        JOIN plane_model AS pm ON pm.id = p.model_id
        WHERE g.id = %s
        """,
        (game_id,),
    )
    game = cursor.fetchone()
    if game is None:
        return None

    cursor.execute(
        """
        SELECT d.id, d.origin_ident, d.destination_ident, d.status, d.reward_money,
               d.reward_reputation, d.deadline_game_time, d.penalty_applied,
               d.accepted_at_game_time, origin.name AS origin_name,
               destination.name AS destination_name, destination.latitude_deg,
               destination.longitude_deg
        FROM delivery d
        JOIN airport origin ON origin.ident = d.origin_ident
        JOIN airport destination ON destination.ident = d.destination_ident
        WHERE d.game_id = %s AND d.status = 'active'
        ORDER BY d.id DESC
        """,
        (game_id,),
    )
    deliveries = cursor.fetchall()
    cargo_items = read_cargo(cursor, game["plane_id"])
    offer_count = count_offers(cursor, game) if game["status"] == "active" else 0
    active_deliveries = [
        {
            "id": str(delivery["id"]),
            "origin": delivery["origin_ident"],
            "origin_name": delivery["origin_name"],
            "destination": delivery["destination_ident"],
            "destination_name": delivery["destination_name"],
            "destination_latitude_deg": delivery["latitude_deg"],
            "destination_longitude_deg": delivery["longitude_deg"],
            "status": delivery["status"],
            "reward_money": float(delivery["reward_money"]),
            "payable_money": float(delivery_payment(
                delivery["reward_money"], delivery["deadline_game_time"] is not None
                and game["game_time"] > delivery["deadline_game_time"],
            )),
            "reward_reputation": delivery["reward_reputation"],
            "deadline_game_time": delivery["deadline_game_time"],
            "penalty_applied": bool(delivery["penalty_applied"]),
            "accepted_at_game_time": delivery["accepted_at_game_time"],
        }
        for delivery in deliveries
    ]

    airport_access = read_airport_access(cursor, game_id).values()
    cursor.execute("SELECT COALESCE(MAX(sequence_no), 0) AS sequence_no FROM airport_visit WHERE game_id = %s", (game_id,))
    sequence = cursor.fetchone()["sequence_no"]
    airport_access = [row for row in airport_access if airport_locked(row, game["game_time"], sequence)]

    cursor.execute(
        """
        SELECT fuel_buy_price, fuel_sell_price
        FROM playable_airport
        WHERE airport_ident = %s
        """,
        (game["location"],),
    )
    market = cursor.fetchone()

    cursor.execute(
        """
        SELECT u.code, u.name, u.description, i.level,
               u.cargo_capacity_bonus, u.fuel_capacity_bonus,
               u.speed_bonus_pct, u.fuel_efficiency_bonus_pct,
               u.condition_loss_reduction_pct
        FROM plane_upgrade_installed AS i
        JOIN plane_upgrade AS u ON u.id = i.upgrade_id
        WHERE i.plane_id = %s
        ORDER BY u.name
        """,
        (game["plane_id"],),
    )
    installed_upgrades = cursor.fetchall()

    cursor.execute(
        """
        SELECT COALESCE(SUM(pi.quantity * i.weight_kg), 0) AS cargo_used
        FROM plane_inventory AS pi
        JOIN item AS i ON i.id = pi.item_id
        WHERE pi.plane_id = %s
        """,
        (game["plane_id"],),
    )
    cargo_summary = cursor.fetchone()

    return {
        "id": game["id"],
        "name": game["name"],
        "state_version": game["state_version"],
        "game_time": game["game_time"],
        "location_ident": game["location"],
        "location_name": game["location_name"],
        "status": game["status"],
        "end_reason": game["end_reason"],
        "money": float(game["money"]),
        "cumulative_income": float(game["cumulative_income"]),
        "reputation": game["reputation"],
        "aircraft": {
            "name": game["aircraft_name"] or "Starter aircraft",
            "model": game["aircraft_model"],
            "manufacturer": game["aircraft_manufacturer"],
        },
        "plane": {
            "name": game["aircraft_name"],
            "status": game["plane_status"],
            "fuel": float(game["fuel"]),
            "fuel_capacity": float(game["fuel_capacity"]),
            "condition_pct": float(game["condition_pct"]),
            "cargo_capacity": game["cargo_capacity"],
            "speed_kmh": float(game["speed_kmh"]),
            "fuel_burn_per_km": float(game["fuel_burn_per_km"]),
            "repair_cost_per_point": float(game["repair_cost_per_point"]),
            "total_flight_time": game["total_flight_time"],
            "total_distance_km": float(game["total_distance_km"]),
            "upgrade_slots": game["upgrade_slots"],
            "wear_reduction_pct": float(sum(row["level"] * row["condition_loss_reduction_pct"]
                                            for row in installed_upgrades)),
            "upgrades": [
                {
                    "code": row["code"],
                    "name": row["name"],
                    "description": row["description"],
                    "level": row["level"],
                    "cargo_capacity_bonus": row["cargo_capacity_bonus"],
                    "fuel_capacity_bonus": float(row["fuel_capacity_bonus"]),
                    "speed_bonus_pct": float(row["speed_bonus_pct"]),
                    "fuel_efficiency_bonus_pct": float(row["fuel_efficiency_bonus_pct"]),
                    "condition_loss_reduction_pct": float(row["condition_loss_reduction_pct"]),
                }
                for row in installed_upgrades
            ],
            "cargo_used": float(cargo_summary["cargo_used"] or 0),
            "last_maintenance_game_time": game["last_maintenance_game_time"],
            "last_maintenance_condition_pct": (
                float(game["last_maintenance_condition_pct"])
                if game["last_maintenance_condition_pct"] is not None else None
            ),
            "maintenance_interval_game_time": (
                game["maintenance_interval_game_time"] or STARTER_AIRCRAFT["maintenance_interval"]
            ),
        },
        "market": {
            "buy_price": float(market["fuel_buy_price"]) if market else 0.0,
            "sell_price": float(market["fuel_sell_price"]) if market else 0.0,
        },
        "delivery_offer_count": offer_count,
        "cargo": {
            "items": cargo_items,
            "occupied_slots": occupied_cargo_slots(cargo_items),
        },
        "active_deliveries": active_deliveries,
        "active_delivery": active_deliveries[0] if active_deliveries else None,
        "airport_access": [
            {
                "airport_ident": row["airport_ident"],
                "is_locked": bool(row["is_locked"]),
                "locked_until_game_time": row["locked_until_game_time"],
                "unlock_at_visit_seq": row["unlock_at_visit_seq"],
                "lock_reason": row["lock_reason"],
            }
            for row in airport_access
        ],
    }


def _round_history_number(value):
    try:
        return round(float(value), 2)
    except (TypeError, ValueError):
        return None


def _history_receipt(row):
    payload = row["response_payload"]
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except ValueError:
            return None
    if not isinstance(payload, dict):
        return None

    command_type = row["command_type"]
    if command_type == "create_game":
        # Creation stores the session state directly rather than the usual
        # {"state": ..., "result": ...} action response envelope.
        state = payload
        result = {}
    else:
        state = payload.get("state") or {}
        result = payload.get("result") or {}

    version = state.get("state_version")
    game_time = state.get("game_time")
    if type(version) is not int or type(game_time) is not int:
        return None

    changes = {}
    events = []
    if command_type == "create_game":
        changes["location"] = state.get("location_ident")
        events.append({"type": "game_created"})
    elif command_type == "fly":
        fuel = _round_history_number(result.get("fuel_required"))
        wear = _round_history_number(result.get("condition_loss"))
        if fuel is not None:
            changes["fuel"] = -fuel
        if wear is not None:
            changes["condition_pct"] = -wear
        destination = result.get("destination_ident")
        if result.get("origin_ident"):
            changes["location"] = destination or state.get("location_ident")
        if destination and not result.get("would_destroy"):
            events.append({"type": "arrived", "airport": destination})
        if result.get("would_destroy"):
            events.append({"type": "aircraft_destroyed"})
    elif command_type in ("refuel", "trade_fuel"):
        direction = result.get("direction", "buy")
        quantity = _round_history_number(result.get("quantity"))
        total = _round_history_number(result.get("total_price"))
        if quantity is not None:
            changes["fuel"] = quantity if direction == "buy" else -quantity
        if total is not None:
            changes["money"] = -total if direction == "buy" else total
        events.append({
            "type": "refueled" if direction == "buy" else "fuel_sold",
            "litres": quantity,
        })
    elif command_type in ("service", "repair"):
        points = _round_history_number(result.get("points"))
        cost = _round_history_number(result.get("cost"))
        if points is not None:
            changes["condition_pct"] = points
        if cost is not None:
            changes["money"] = -cost
        if result.get("minutes") is not None:
            changes["game_time"] = result["minutes"]
        events.append({
            "type": "serviced",
            "condition_after": _round_history_number(result.get("condition_after")),
        })
    elif command_type == "wait":
        minutes = result.get("minutes")
        if minutes is not None:
            changes["game_time"] = minutes
        events.append({"type": "waited", "minutes": minutes})
    elif command_type == "buy_upgrade":
        changes["money"] = -result["cost"]
        events.append({"type": "upgrade_purchased", "upgrade": result["name"], "level": result["level"]})

    delivery_events = result.get("delivery_events") or []
    events.extend(delivery_events)
    if command_type == "fly" and result.get("would_destroy"):
        events.append({"type": "game_ended", "reason": "aircraft_destroyed"})
    money = sum(Decimal(str(event.get("paid_money", 0))) for event in delivery_events)
    reputation = sum(event.get("reputation_delta", 0) for event in delivery_events)
    if money:
        changes["money"] = round(changes.get("money", 0) + float(money), 2)
    if reputation:
        changes["reputation"] = reputation

    return {
        "command_id": row["command_id"],
        "state_version": version,
        "type": command_type,
        "game_time": game_time,
        "changes": {key: value for key, value in changes.items() if value is not None},
        "events": [event for event in events if all(value is not None for value in event.values())],
    }


HISTORY_PAGE_SIZE = 100


def _ensure_session_catalog(cursor):
    aircraft = STARTER_AIRCRAFT
    cursor.execute(
        "SELECT active FROM plane_model WHERE code = %s",
        (STARTER_AIRCRAFT_CODE,),
    )
    model = cursor.fetchone()
    if model is None:
        cursor.execute(
            """
            INSERT INTO plane_model (
                code, name, manufacturer, description, base_cargo_capacity,
                base_fuel_capacity, base_speed_kmh, base_fuel_burn_per_km,
                base_condition_pct, purchase_price, repair_cost_per_point,
                maintenance_interval_game_time, upgrade_slots, active
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 100.00, 0.00, %s, %s, %s, 1)
            """,
            (
                STARTER_AIRCRAFT_CODE,
                aircraft["name"],
                aircraft["manufacturer"],
                aircraft["description"],
                aircraft["cargo_capacity"],
                aircraft["fuel_capacity"],
                aircraft["speed_kmh"],
                aircraft["fuel_burn_per_km"],
                aircraft["repair_cost_per_point"],
                aircraft["maintenance_interval"],
                aircraft["upgrade_slots"],
            ),
        )
    else:
        cursor.execute(
            "UPDATE plane_model SET base_cargo_capacity = %s, active = 1 WHERE code = %s",
            (aircraft["cargo_capacity"], STARTER_AIRCRAFT_CODE),
        )

    cursor.execute(
        "SELECT is_active FROM playable_airport WHERE airport_ident = %s",
        (STARTING_AIRPORT,),
    )
    airport = cursor.fetchone()
    if airport is None:
        cursor.execute(
            """
            INSERT INTO playable_airport (
                airport_ident, fuel_buy_price, fuel_sell_price, today_date,
                week_start_date, is_active
            ) VALUES (
                %s, 2.5000, 1.5000, CURRENT_DATE(),
                DATE_SUB(CURRENT_DATE(), INTERVAL WEEKDAY(CURRENT_DATE()) DAY), 1
            )
            """,
            (STARTING_AIRPORT,),
        )
    elif not airport["is_active"]:
        cursor.execute(
            "UPDATE playable_airport SET is_active = 1 WHERE airport_ident = %s",
            (STARTING_AIRPORT,),
        )


def _bearer_key():
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return None
    key = auth_header[7:].strip()
    return key or None


def _find_account(cursor, player_key):
    key = normalise_key(player_key)
    if not key:
        return None
    # Narrow the scan with the stored prefix; NULL supports accounts created
    # before the prefix column existed.
    cursor.execute(
        "SELECT id, username, display_name, secret_key_hash, is_local "
        "FROM player_account "
        "WHERE is_active = 1 AND (secret_key_prefix = %s OR secret_key_prefix IS NULL)",
        (key_prefix(key),),
    )
    for account in cursor.fetchall():
        if verify_key(key, account["secret_key_hash"]):
            return account
    return None


def _canonical_game_id(game_id):
    try:
        parsed = uuid.UUID(game_id)
    except (ValueError, AttributeError):
        raise ActionError("GAME_NOT_FOUND", "Game session not found.", 404)
    canonical = str(parsed)
    if game_id.lower() != canonical:
        raise ActionError("GAME_NOT_FOUND", "Game session not found.", 404)
    return canonical


def _authorize_game(cursor, game_id):
    player_key = _bearer_key()
    if not player_key:
        raise ActionError("UNAUTHENTICATED", "Missing player key.", 401)
    account = _find_account(cursor, player_key)
    if account is None:
        raise ActionError("UNAUTHENTICATED", "Invalid player key.", 401)
    cursor.execute("SELECT user_id FROM game WHERE id = %s", (game_id,))
    game = cursor.fetchone()
    if game is None:
        raise ActionError("GAME_NOT_FOUND", "Game session not found.", 404)
    if int(game["user_id"]) != int(account["id"]):
        raise ActionError("FORBIDDEN", "This game belongs to another pilot.", 403)
    return account


def _decimal_param(value, field):
    try:
        number = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        raise ActionError(
            "INVALID_INPUT", f"{field} must be a number.", 422
        )
    if not number.is_finite():
        raise ActionError("INVALID_INPUT", f"{field} must be a finite number.", 422)
    return number


def _game_time(cursor, game):
    return int(game["game_time"])


def _plane_for_update(cursor, game_id):
    cursor.execute(
        """
        SELECT p.*, pm.repair_cost_per_point
        FROM plane AS p
        JOIN plane_model AS pm ON pm.id = p.model_id
        WHERE p.game_id = %s
        FOR UPDATE
        """,
        (game_id,),
    )
    plane = cursor.fetchone()
    if plane is None:
        raise ActionError("GAME_NOT_FOUND", "Aircraft not found for this game.", 404)
    return plane


def _apply_fuel_trade(cursor, game, params):
    if set(params) - {"direction", "litres", "quantity"} or ("litres" in params and "quantity" in params):
        raise ActionError("INVALID_INPUT", "Provide one fuel quantity and a direction.", 422)
    direction = params.get("direction", "buy")
    if direction not in ("buy", "sell"):
        raise ActionError("INVALID_INPUT", "direction must be buy or sell.", 422)

    cursor.execute(
        "SELECT fuel_buy_price, fuel_sell_price FROM playable_airport "
        "WHERE airport_ident = %s AND is_active = 1",
        (game["location"],),
    )
    market = cursor.fetchone()
    if market is None:
        raise ActionError("ROUTE_UNAVAILABLE", "Fuel is not available at this airport.", 409)

    plane = _plane_for_update(cursor, game["id"])
    fuel = Decimal(str(plane["fuel"]))
    capacity = Decimal(str(plane["fuel_capacity"]))
    money = Decimal(str(game["money"]))
    unit_price = Decimal(str(market["fuel_buy_price"] if direction == "buy" else market["fuel_sell_price"]))

    requested = params.get("litres", params.get("quantity"))
    if requested == "full":
        available = capacity - fuel if direction == "buy" else fuel
        quantity = available.to_integral_value(rounding=ROUND_FLOOR)
    else:
        quantity = _decimal_param(requested, "litres")

    if quantity <= 0 or quantity != quantity.to_integral_value():
        raise ActionError("INVALID_INPUT", "Quantity must be a positive whole number of litres.", 422)
    if direction == "buy" and quantity > capacity - fuel:
        raise ActionError(
            "TANK_CAPACITY",
            "The tank does not have enough free space for that quantity.",
            409,
        )
    if direction == "sell" and quantity > fuel:
        raise ActionError("INSUFFICIENT_FUEL", "Not enough fuel to sell.", 409)

    total_price = (quantity * unit_price).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if direction == "buy" and total_price > money:
        raise ActionError("INSUFFICIENT_FUNDS", "Not enough credits for this fuel purchase.", 409)

    new_fuel = fuel + quantity if direction == "buy" else fuel - quantity
    new_money = money - total_price if direction == "buy" else money + total_price
    cursor.execute(
        "UPDATE plane SET fuel = %s WHERE game_id = %s",
        (new_fuel, game["id"]),
    )
    cursor.execute(
        "UPDATE game SET money = %s WHERE id = %s",
        (new_money, game["id"]),
    )
    cursor.execute(
        """
        INSERT INTO fuel_trade
            (game_id, airport_ident, direction, quantity, unit_price, total_price, game_time, result)
        VALUES (%s, %s, %s, %s, %s, %s, %s, 'applied')
        """,
        (
            game["id"],
            game["location"],
            direction,
            quantity,
            unit_price,
            total_price,
            _game_time(cursor, game),
        ),
    )
    return {
        "direction": direction,
        "quantity": float(quantity),
        "unit_price": float(unit_price),
        "total_price": float(total_price),
        "fuel": float(new_fuel),
        "money": float(new_money),
    }


def _apply_refuel(cursor, game, params):
    return _apply_fuel_trade(cursor, game, {**params, "direction": "buy"})


def _apply_service(cursor, game, params):
    plane = _plane_for_update(cursor, game["id"])
    condition = Decimal(str(plane["condition_pct"]))
    missing = Decimal("100.00") - condition
    package = params.get("package")
    if package == "inspection":
        points = Decimal("0.00")
        cost = Decimal("120.00")
        maintenance_type = "inspection"
    elif package == "standard":
        if missing <= 0:
            raise ActionError("REPAIR_LIMIT", "The aircraft is already in perfect condition.", 409)
        points = min(Decimal("2.00"), missing)
        cost = (Decimal("420.00") * points / Decimal("2.00")).quantize(Decimal("0.01"))
        maintenance_type = "service"
    elif package == "full_overhaul":
        if missing <= 0:
            raise ActionError("REPAIR_LIMIT", "The aircraft is already in perfect condition.", 409)
        points = missing
        cost = (points * Decimal("210.00")).quantize(Decimal("0.01"))
        maintenance_type = "service"
    else:
        if missing <= 0:
            raise ActionError("REPAIR_LIMIT", "The aircraft is already in perfect condition.", 409)
        requested = params.get("points", params.get("condition"))
        if requested is None or requested == "full":
            points = missing
        else:
            points = _decimal_param(requested, "points")
        if points <= 0:
            raise ActionError("INVALID_INPUT", "Repair points must be greater than zero.", 422)
        if points > missing:
            raise ActionError("REPAIR_LIMIT", "Cannot repair more condition than the aircraft is missing.", 409)
        rate = Decimal(str(plane["repair_cost_per_point"]))
        cost = (points * rate).quantize(Decimal("0.01"))
        maintenance_type = "repair"

    money = Decimal(str(game["money"]))
    if cost > money:
        raise ActionError("INSUFFICIENT_FUNDS", "Not enough credits for this repair.", 409)

    condition_after = condition + points
    minutes = 60
    game_time = _game_time(cursor, game) + minutes
    cursor.execute(
        """
        UPDATE plane
        SET condition_pct = %s,
            last_maintenance_game_time = %s,
            last_maintenance_condition_pct = %s
        WHERE game_id = %s
        """,
        (condition_after, game_time, condition_after, game["id"]),
    )
    cursor.execute(
        "UPDATE game SET money = %s, game_time = %s WHERE id = %s",
        (money - cost, game_time, game["id"]),
    )
    cursor.execute(
        """
        INSERT INTO plane_maintenance
            (plane_id, airport_ident, game_time, maintenance_type,
             condition_before, condition_after, cost, notes)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            plane["id"],
            game["location"],
            game_time,
            maintenance_type,
            condition,
            condition_after,
            cost,
            f"{package or 'repair'} performed at the airport",
        ),
    )
    return {
        "points": float(points),
        "condition_after": float(condition_after),
        "minutes": minutes,
        "cost": float(cost),
        "money": float(money - cost),
        "package": package,
    }


def _apply_wait(cursor, game, params):
    minutes = params.get("minutes")
    if type(minutes) is not int or not 1 <= minutes <= 120:
        raise ActionError("INVALID_INPUT", "minutes must be an integer between 1 and 120.", 422)
    new_time = _game_time(cursor, game) + minutes
    cursor.execute("UPDATE game SET game_time = %s WHERE id = %s", (new_time, game["id"]))
    return {"minutes": minutes, "game_time": new_time}


COMMAND_HANDLERS = {
    "fly": fly,
    "refuel": _apply_refuel,
    "trade_fuel": _apply_fuel_trade,
    "service": _apply_service,
    "repair": _apply_service,
    "wait": _apply_wait,
    "accept_delivery": accept_delivery,
    "buy_upgrade": buy_upgrade,
}


@games_bp.get("/games/<game_id>/upgrades")
def get_upgrades(game_id):
    try:
        canonical_id = _canonical_game_id(game_id)
        with get_db().cursor() as cursor:
            _authorize_game(cursor, canonical_id)
            return jsonify(list_upgrades(cursor, canonical_id))
    except ActionError as error:
        return jsonify({"error": str(error), "code": error.code}), error.status
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to load aircraft upgrades")
        return jsonify({"error": "Aircraft upgrades are temporarily unavailable."}), 503


@games_bp.post("/games")
def create_game():
    if request.data and not request.is_json:
        return jsonify({"error": "request body must be JSON"}), 400

    try:
        data = request.get_json(silent=False) if request.data else {}
    except Exception:
        return jsonify({"error": "invalid JSON request body"}), 400

    if not isinstance(data, dict):
        return jsonify({"error": "request body must be a JSON object"}), 400

    username = data.get("username")
    if username is not None:
        if not isinstance(username, str) or not username.strip():
            return jsonify({"error": "username must be a non-empty string"}), 400
        username = username.strip()
        if len(username) > 40:
            return jsonify({"error": "username must be 40 characters or fewer"}), 400

    game_name = data.get("name")
    if game_name is not None:
        if not isinstance(game_name, str) or not game_name.strip():
            return jsonify({"error": "name must be a non-empty string"}), 400
        game_name = game_name.strip()
        if len(game_name) > 40:
            return jsonify({"error": "name must be 40 characters or fewer"}), 400

    unknown_fields = set(data) - {"username", "name"}
    if unknown_fields:
        return jsonify({"error": "unsupported request fields", "fields": sorted(unknown_fields)}), 400

    command_id = request.headers.get("Idempotency-Key")
    if command_id is not None:
        try:
            command_id = str(uuid.UUID(command_id))
        except ValueError:
            return jsonify({"error": "Idempotency-Key must be a UUID"}), 400
    game_id = command_id or str(uuid.uuid4())
    params = {"username": username, "name": game_name}
    payload = action_request(game_id, "create_game", params, 1)

    player_key = _bearer_key()
    conn = None
    lock_held = False
    try:
        conn = get_db()
        account = None
        if player_key is not None:
            with conn.cursor() as cursor:
                account = _find_account(cursor, player_key)
            conn.rollback()
            if account is None:
                return jsonify({"error": "UNAUTHENTICATED", "message": "Invalid player key"}), 401

        # Game creation touches shared catalog and account indexes. Serialising
        # short creation bursts avoids InnoDB deadlocks between retried
        # idempotent creates without slowing ordinary gameplay.
        with conn.cursor() as cursor:
            cursor.execute("SELECT GET_LOCK(%s, 10) AS acquired", (CREATE_GAME_LOCK,))
            lock_held = cursor.fetchone()["acquired"] == 1
        if not lock_held:
            return jsonify({"error": "game creation is busy, please retry"}), 503

        conn.begin()
        with conn.cursor() as cursor:
            # Reference data is seeded in its own short transaction: keeping the
            # shared catalog upserts out of the per-game transaction avoids
            # deadlocks when two pilots create a game at the same time.
            _ensure_session_catalog(cursor)
        conn.commit()

        conn.begin()
        with conn.cursor() as cursor:
            cursor.execute("SELECT id FROM game WHERE id = %s FOR UPDATE", (game_id,))
            if cursor.fetchone() is not None:
                previous = previous_action(cursor, game_id, game_id, "create_game", payload)
                if previous is None:
                    raise ActionError("COMMAND_ID_REUSED", "This game identifier is already in use.")
                conn.rollback()
                return jsonify(previous), 201

            cursor.execute(
                """
                SELECT a.ident,
                       pm.id AS model_id, pm.name AS model_name,
                       pm.base_cargo_capacity, pm.base_fuel_capacity,
                       pm.base_speed_kmh, pm.base_fuel_burn_per_km
                FROM airport AS a
                JOIN playable_airport AS pa
                  ON pa.airport_ident = a.ident AND pa.is_active = 1
                JOIN plane_model AS pm
                  ON pm.code = %s AND pm.active = 1
                WHERE a.ident = %s
                LIMIT 1
                """,
                (STARTER_AIRCRAFT_CODE, STARTING_AIRPORT),
            )
            starter = cursor.fetchone()
            if starter is None:
                conn.rollback()
                return jsonify({"error": "game catalog is not initialized"}), 503

            plain_key = None
            if account is not None:
                user_id = account["id"]
                account_username = account["username"]
                resolved_name = game_name or username or account["display_name"] or account["username"]
            else:
                account_username = f"local-{game_id.replace('-', '')}"
                secret_hash, plain_key = generate_and_hash_key()
                cursor.execute(
                    """
                    INSERT INTO player_account
                        (username, display_name, secret_key_hash, secret_key_prefix, is_active, is_local)
                    VALUES (%s, %s, %s, %s, 1, 1)
                    """,
                    (account_username, username or "Local player", secret_hash, key_prefix(plain_key)),
                )
                user_id = cursor.lastrowid
                resolved_name = game_name or username or DEFAULT_GAME_NAME

            cursor.execute(
                """
                INSERT INTO game (id, user_id, name, location, money, reputation, status)
                VALUES (%s, %s, %s, %s, %s, %s, 'active')
                """,
                (
                    game_id,
                    user_id,
                    resolved_name[:40],
                    starter["ident"],
                    STARTING_MONEY,
                    STARTING_REPUTATION,
                ),
            )

            cursor.execute(
                """
                INSERT INTO plane
                    (game_id, model_id, name, condition_pct, fuel,
                     cargo_capacity, fuel_capacity, speed_kmh, fuel_burn_per_km)
                VALUES (%s, %s, %s, 100.00, %s, %s, %s, %s, %s)
                """,
                (
                    game_id,
                    starter["model_id"],
                    starter["model_name"],
                    starter["base_fuel_capacity"],
                    starter["base_cargo_capacity"],
                    starter["base_fuel_capacity"],
                    starter["base_speed_kmh"],
                    starter["base_fuel_burn_per_km"],
                ),
            )

            cursor.execute(
                "INSERT INTO airport_visit (game_id, airport_ident, sequence_no, arrived_at_game_time) "
                "VALUES (%s, %s, 1, 0)",
                (game_id, starter["ident"]),
            )

            refresh_offers(cursor, game_id)
            state = _session_state(cursor, game_id)
            state["username"] = account_username
            if plain_key is not None:
                state["plain_key"] = plain_key
            state = record_action(cursor, game_id, game_id, "create_game", payload, state)
        conn.commit()
        return jsonify(state), 201
    except ActionError as error:
        if conn is not None:
            rollback_action(conn)
        return jsonify({"error": str(error), "code": error.code}), error.status
    except pymysql.MySQLError:
        if conn is not None:
            rollback_action(conn)
        current_app.logger.exception("Failed to create a game session")
        return jsonify({"error": "database error while creating game session"}), 503
    except Exception:
        if conn is not None:
            rollback_action(conn)
        raise
    finally:
        if lock_held and conn is not None and conn.open:
            try:
                with conn.cursor() as cursor:
                    cursor.execute("SELECT RELEASE_LOCK(%s)", (CREATE_GAME_LOCK,))
            except pymysql.MySQLError:
                pass


@games_bp.get("/games")
def list_games():
    player_key = _bearer_key()
    if not player_key:
        return jsonify({"error": "UNAUTHENTICATED", "message": "Missing or invalid Authorization header"}), 401

    # The client may state which pilot it expects to be signed in as. Refuse
    # rather than return a different account's games so a mismatched local
    # account can never silently play someone else's save.
    expected_username = (request.args.get("username") or "").strip()
    if len(expected_username) > 40:
        return jsonify({"error": "UNAUTHENTICATED", "message": "Invalid player key"}), 401

    try:
        conn = get_db()
        with conn.cursor() as cursor:
            account = _find_account(cursor, player_key)
            if account is None:
                return jsonify({"error": "UNAUTHENTICATED", "message": "Invalid player key"}), 401
            if expected_username and account["username"] != expected_username:
                return jsonify({
                    "error": "ACCOUNT_MISMATCH",
                    "code": "ACCOUNT_MISMATCH",
                    "message": "This player key belongs to a different pilot.",
                }), 403

            cursor.execute(
                """
                SELECT g.id, g.name, g.location, g.money, g.reputation, g.status,
                       g.game_time, g.state_version, g.updated_at,
                       p.fuel, p.fuel_capacity, p.condition_pct,
                       p.speed_kmh, p.fuel_burn_per_km, p.cargo_capacity,
                       pm.name AS aircraft_name
                FROM game AS g
                JOIN plane AS p ON p.game_id = g.id
                JOIN plane_model AS pm ON pm.id = p.model_id
                WHERE g.user_id = %s
                ORDER BY g.updated_at DESC, g.id ASC
                """,
                (account["id"],),
            )
            games = cursor.fetchall()

        result = []
        for row in games:
            result.append({
                "id": row["id"],
                "name": row["name"],
                "location_ident": row["location"],
                "money": float(row["money"]),
                "reputation": row["reputation"],
                "status": row["status"],
                "game_time": row["game_time"],
                "state_version": row["state_version"],
                "updated_at": row["updated_at"].isoformat() if row["updated_at"] else None,
                "aircraft": {"name": row["aircraft_name"]},
                "plane": {
                    "fuel": float(row["fuel"]),
                    "fuel_capacity": float(row["fuel_capacity"]),
                    "condition_pct": float(row["condition_pct"]),
                    "speed_kmh": float(row["speed_kmh"]),
                    "fuel_burn_per_km": float(row["fuel_burn_per_km"]),
                    "cargo_capacity": row["cargo_capacity"],
                },
            })

        return jsonify(result)
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to list games")
        return jsonify({"error": "database error while listing games"}), 503


@games_bp.get("/games/<game_id>")
def get_game(game_id):
    try:
        canonical_id = _canonical_game_id(game_id)
    except ActionError as error:
        return jsonify({"error": str(error), "code": error.code}), error.status

    try:
        conn = get_db()
        with conn.cursor() as cursor:
            _authorize_game(cursor, canonical_id)
            state = _session_state(cursor, canonical_id)
        if state is None:
            return jsonify({"error": "game session not found"}), 404
        return jsonify(state)
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to retrieve game session %s", canonical_id)
        return jsonify({"error": "database error while retrieving game session"}), 503


@games_bp.get("/games/<game_id>/deliveries")
def get_deliveries(game_id):
    """List real delivery offers for this game at its current airport."""
    try:
        canonical_id = _canonical_game_id(game_id)
    except ActionError as error:
        return jsonify({"error": str(error), "code": error.code}), error.status

    try:
        with get_db().cursor() as cursor:
            _authorize_game(cursor, canonical_id)
            cursor.execute(
                """
                SELECT g.id, g.location, g.game_time, g.state_version, g.status,
                       a.name AS airport_name, p.cargo_capacity,
                       p.id AS plane_id, p.fuel, p.fuel_capacity, p.fuel_burn_per_km,
                       p.condition_pct, p.speed_kmh
                FROM game g JOIN airport a ON a.ident = g.location
                JOIN plane p ON p.game_id = g.id WHERE g.id = %s
                """,
                (canonical_id,),
            )
            game = cursor.fetchone()
            if game is None:
                return jsonify({"error": "game session not found"}), 404

            cargo_occupied = occupied_cargo_slots(read_cargo(cursor, game["plane_id"]))
            game["wear_reduction_pct"] = read_wear_reduction(cursor, canonical_id)
            cargo_available = max(0, game["cargo_capacity"] - cargo_occupied)

            cursor.execute(
                f"""
                SELECT d.id, d.origin_ident, d.destination_ident,
                       origin.name AS origin_name, destination.name AS destination_name,
                       d.reward_money, d.reward_reputation, d.time_limit,
                       d.offered_at_game_time,
                       origin.latitude_deg AS origin_lat, origin.longitude_deg AS origin_lon,
                       destination.latitude_deg AS destination_lat, destination.longitude_deg AS destination_lon,
                       i.name AS item_name, di.quantity, i.weight_kg, i.cargo_size
                FROM delivery d
                JOIN airport origin ON origin.ident = d.origin_ident
                JOIN airport destination ON destination.ident = d.destination_ident
                LEFT JOIN delivery_item di ON di.delivery_id = d.id
                LEFT JOIN item i ON i.id = di.item_id
                WHERE {OFFER_SCOPE}
                ORDER BY d.id, i.name
                """,
                offer_scope(game),
            )
            rows = cursor.fetchall() if game["status"] == "active" else []

        offers = {}
        for row in rows:
            offer_id = int(row["id"])
            if offer_id not in offers:
                origin = {"latitude_deg": row["origin_lat"], "longitude_deg": row["origin_lon"]}
                destination = {"latitude_deg": row["destination_lat"], "longitude_deg": row["destination_lon"]}
                load = 0
                estimate = None
                if game["speed_kmh"] > 0 and game["fuel_capacity"] > 0:
                    estimate = flight_estimate(origin, destination, game)
                    load = estimate["fuel_required"] / float(game["fuel_capacity"])
                minutes = row["time_limit"] - 60
                difficulty = "hard" if minutes >= 150 or load >= 0.75 else (
                    "medium" if minutes >= 90 or load >= 0.4 else "easy"
                )
                offers[offer_id] = {
                    "id": str(offer_id),
                    "origin": row["origin_ident"],
                    "origin_name": row["origin_name"],
                    "destination": row["destination_ident"],
                    "destination_name": row["destination_name"],
                    "distance_km": estimate["distance_km"] if estimate else None,
                    "reward_money": float(row["reward_money"]),
                    "reward_reputation": row["reward_reputation"],
                    "time_limit": row["time_limit"],
                    "offered_at_game_time": row["offered_at_game_time"],
                    "expires_at_game_time": row["offered_at_game_time"] + OFFER_VALIDITY,
                    "difficulty": difficulty,
                    "total_weight_kg": 0.0,
                    "cargo": [],
                }
            offer = offers[offer_id]
            if row["item_name"] is not None:
                offer["total_weight_kg"] += float(row["weight_kg"] * row["quantity"])
                offer["cargo"].append({
                    "name": row["item_name"],
                    "quantity": row["quantity"],
                    "weight_kg": float(row["weight_kg"]),
                    "cargo_size": row["cargo_size"],
                })

        return jsonify({
            "airport": {"ident": game["location"], "name": game["airport_name"]},
            "game_time": game["game_time"],
            "state_version": game["state_version"],
            "cargo_capacity": game["cargo_capacity"],
            "cargo_available": cargo_available,
            "cargo_occupied": cargo_occupied,
            "offers": list(offers.values()),
        })
    except ActionError as error:
        return jsonify({"error": str(error), "code": error.code}), error.status
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to list delivery offers for game %s", canonical_id)
        return jsonify({"error": "Delivery offers are unavailable.", "code": "STORAGE_UNAVAILABLE"}), 503


@games_bp.get("/games/<game_id>/visits")
def get_visits(game_id):
    try:
        game_id = _canonical_game_id(game_id)
        with get_db().cursor() as cursor:
            _authorize_game(cursor, game_id)
            cursor.execute("SELECT location, game_time, state_version FROM game WHERE id = %s", (game_id,))
            game = cursor.fetchone()
            visits = read_visit_history(cursor, game_id)
            departures = read_last_departures(cursor, game_id)
        return jsonify({
            "game_id": game_id, "location_ident": game["location"],
            "game_time": game["game_time"], "state_version": game["state_version"],
            "visits": visits, "last_departures": departures,
        })
    except ActionError as error:
        return jsonify({"error": str(error), "code": error.code}), error.status
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to retrieve airport visits")
        return jsonify({"error": "Airport history is unavailable.", "code": "STORAGE_UNAVAILABLE"}), 503


@games_bp.get("/games/<game_id>/history")
def get_history(game_id):
    try:
        canonical_id = _canonical_game_id(game_id)
    except ActionError as error:
        return jsonify({"error": str(error), "code": error.code}), error.status

    after_raw = request.args.get("after_version", "0")
    if not re.fullmatch(r"[0-9]{1,18}", after_raw):
        return jsonify({"error": "after_version must be a non-negative integer."}), 400
    after_version = int(after_raw)

    try:
        with get_db().cursor() as cursor:
            _authorize_game(cursor, canonical_id)
            cursor.execute(
                """
                SELECT command_id, command_type, response_payload
                FROM action_log
                WHERE game_id = %s
                ORDER BY id ASC
                """,
                (canonical_id,),
            )
            rows = cursor.fetchall()
    except ActionError as error:
        return jsonify({"error": str(error), "code": error.code}), error.status
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to read history for game %s", canonical_id)
        return jsonify({"error": "Game history is unavailable.", "code": "STORAGE_UNAVAILABLE"}), 503

    receipts = []
    for row in rows:
        receipt = _history_receipt(row)
        if receipt is None or receipt["state_version"] <= after_version:
            continue
        receipts.append(receipt)
        if len(receipts) > HISTORY_PAGE_SIZE:
            break

    page = receipts[:HISTORY_PAGE_SIZE]
    next_after_version = page[-1]["state_version"] if len(receipts) > HISTORY_PAGE_SIZE else None
    return jsonify({"receipts": page, "next_after_version": next_after_version})


@games_bp.post("/games/<game_id>/commands")
def game_command(game_id):
    try:
        canonical_id = _canonical_game_id(game_id)
    except ActionError as error:
        return jsonify({"error": str(error), "code": error.code}), error.status

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "request body must be a JSON object"}), 400
    required_fields = {"command_id", "type", "params", "expected_version"}
    if set(data) != required_fields:
        return jsonify({"error": "Command requires command_id, type, params and expected_version."}), 400

    command_id = data.get("command_id")
    expected_version = data.get("expected_version")
    command_type = data.get("type")
    params = data.get("params", {})

    handler = COMMAND_HANDLERS.get(command_type) if isinstance(command_type, str) else None
    if handler is None:
        return jsonify({"error": "unsupported action type", "code": "INVALID_COMMAND"}), 422
    if command_type == "fly" and (
        not isinstance(params, dict)
        or set(params) != {"destination_ident"}
        or not isinstance(params["destination_ident"], str)
        or not re.fullmatch(r"[A-Za-z0-9_-]{1,8}", params["destination_ident"])
    ):
        return jsonify({"error": "A valid destination_ident is required."}), 400

    conn = None
    try:
        conn = get_db()
        with conn.cursor() as cursor:
            _authorize_game(cursor, canonical_id)
        conn.rollback()
        def apply_and_refresh(cursor, game, action_params):
            result = handler(cursor, game, action_params)
            delivery_events = settle_deliveries(cursor, game, arrived=command_type == "fly")
            if delivery_events:
                result["delivery_events"] = delivery_events
            refresh_offers(cursor, game["id"])
            return result

        response = save_action(
            conn,
            canonical_id,
            command_id,
            command_type,
            params,
            expected_version,
            apply_and_refresh,
            _session_state,
        )
        return jsonify(response)
    except ActionError as error:
        if conn is not None:
            rollback_action(conn)
        return jsonify({"error": str(error), "code": error.code}), error.status
    except pymysql.MySQLError:
        if conn is not None:
            rollback_action(conn)
        current_app.logger.exception("Failed to run command on game %s", canonical_id)
        return jsonify({"error": "database error while applying the action"}), 503
    except Exception:
        if conn is not None:
            rollback_action(conn)
        raise


@games_bp.delete("/games/<game_id>")
def delete_game(game_id):
    try:
        canonical_id = _canonical_game_id(game_id)
    except ActionError as error:
        return jsonify({"error": str(error), "code": error.code}), error.status

    conn = None
    try:
        conn = get_db()
        with conn.cursor() as cursor:
            _authorize_game(cursor, canonical_id)
            cursor.execute("DELETE FROM game WHERE id = %s", (canonical_id,))
        conn.commit()
        return "", 204
    except ActionError as error:
        if conn is not None:
            rollback_action(conn)
        return jsonify({"error": str(error), "code": error.code}), error.status
    except pymysql.MySQLError:
        if conn is not None:
            rollback_action(conn)
        current_app.logger.exception("Failed to delete game %s", canonical_id)
        return jsonify({"error": "database error while deleting the game"}), 503


@games_bp.get("/airports")
def get_airports():
    try:
        conn = get_db()
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT a.ident, a.name, a.latitude_deg, a.longitude_deg,
                       a.iso_country, a.municipality, a.iata_code,
                       pa.fuel_buy_price, pa.fuel_sell_price
                FROM airport AS a
                JOIN playable_airport AS pa
                  ON pa.airport_ident = a.ident AND pa.is_active = 1
                WHERE a.type IN ('small_airport', 'medium_airport', 'large_airport')
                  AND a.latitude_deg IS NOT NULL
                  AND a.longitude_deg IS NOT NULL
                ORDER BY a.ident
                """
            )
            airports = cursor.fetchall()

        result = []
        for row in airports:
            result.append({
                "ident": row["ident"],
                "name": row["name"],
                "latitude_deg": float(row["latitude_deg"]),
                "longitude_deg": float(row["longitude_deg"]),
                "iso_country": row["iso_country"],
                "municipality": row["municipality"],
                "iata_code": row["iata_code"],
                "fuel_buy_price": float(row["fuel_buy_price"]),
                "fuel_sell_price": float(row["fuel_sell_price"])
            })

        return jsonify({"airports": result})
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to retrieve airports")
        return jsonify({"error": "database error while retrieving airports"}), 503
