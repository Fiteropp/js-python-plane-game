import math
from decimal import Decimal, ROUND_CEILING

from flight_fuel_calc.flight_distance import Fuel_consumption
from services.actions import ActionError
from services.restrictions import read_airport_access, record_return_lock
from services.upgrades import read_wear_reduction

MAX_FLIGHT_DISTANCE_KM = 800


def flight_estimate(origin, destination, plane):
    condition = float(plane["condition_pct"])
    estimate = Fuel_consumption(
        origin, destination, float(plane["fuel"]), float(plane["fuel_capacity"]),
        float(plane["fuel_burn_per_km"]), max(condition, 0.01),
        normal_speed=float(plane["speed_kmh"]),
        damaged_speed=float(plane["speed_kmh"]) * 0.8,
    ).fuel()
    distance = estimate["distance"]
    wear_factor = 1 - Decimal(str(plane.get("wear_reduction_pct", 0))) / 100
    wear = ((1 + Decimal(str(distance)) / 200) * wear_factor).quantize(Decimal("0.01"), rounding=ROUND_CEILING)
    speed = Decimal(str(plane["speed_kmh"]))
    if condition < 50:
        speed *= Decimal("0.8")
    minutes = 30 + Decimal(str(distance)) * 60 / speed
    return {
        "distance_km": distance,
        "fuel_required": estimate["fuel_required"],
        "condition_loss": float(wear),
        "flight_minutes": math.ceil(minutes),
        "would_destroy": wear >= Decimal(str(condition)),
    }


def airport_locked(access, game_time, visit_seq):
    if not access or not access["is_locked"]:
        return False
    until = access["locked_until_game_time"]
    visit = access["unlock_at_visit_seq"]
    return ((until is None and visit is None)
            or (until is not None and until > game_time)
            or (visit is not None and visit > visit_seq))


def fly(cursor, game, params):
    destination_ident = params["destination_ident"].upper()
    if destination_ident == game["location"]:
        raise ActionError("ROUTE_UNAVAILABLE", "Choose a different airport.", 422)

    cursor.execute("""
        SELECT a.ident, a.latitude_deg, a.longitude_deg, p.is_active
        FROM airport a JOIN playable_airport p ON p.airport_ident = a.ident
        WHERE a.ident IN (%s, %s)
          AND a.latitude_deg BETWEEN -90 AND 90
          AND a.longitude_deg BETWEEN -180 AND 180
    """, (game["location"], destination_ident))
    airports = {row["ident"]: row for row in cursor.fetchall()}
    origin = airports.get(game["location"])
    destination = airports.get(destination_ident)
    if origin is None:
        raise ActionError("DATASET_INVALID", "Current airport data is incomplete.", 503)
    if destination is None or not destination["is_active"]:
        raise ActionError("AIRPORT_UNAVAILABLE", "Destination is not available.", 422)

    cursor.execute("SELECT * FROM plane WHERE game_id = %s FOR UPDATE", (game["id"],))
    plane = cursor.fetchone()
    if plane is None:
        raise ActionError("DATASET_INVALID", "Aircraft data is missing.", 503)
    if plane["condition_pct"] <= 0 or plane["status"] == "destroyed":
        raise ActionError("AIRCRAFT_DESTROYED", "The aircraft is destroyed.")
    if plane["status"] != "active":
        raise ActionError("AIRCRAFT_UNAVAILABLE", "The aircraft is not ready to fly.")

    plane["wear_reduction_pct"] = read_wear_reduction(cursor, game["id"])
    estimate = flight_estimate(origin, destination, plane)
    if estimate["distance_km"] > MAX_FLIGHT_DISTANCE_KM:
        raise ActionError("ROUTE_UNAVAILABLE", f"Flights cannot exceed {MAX_FLIGHT_DISTANCE_KM} km.", 422)
    cursor.execute("""
        SELECT * FROM airport_visit WHERE game_id = %s
        ORDER BY sequence_no DESC LIMIT 1 FOR UPDATE
    """, (game["id"],))
    visit = cursor.fetchone()
    sequence = visit["sequence_no"] if visit else 0
    lock = read_airport_access(cursor, game["id"]).get(destination_ident)
    if airport_locked(lock, game["game_time"], sequence):
        until = lock["locked_until_game_time"]
        message = "This airport is temporarily locked."
        if until is not None and until > game["game_time"]:
            message = f"Return is locked until game minute {until}. Wait {until - game['game_time']} minutes."
        raise ActionError("AIRPORT_LOCKED", message)
    fuel = Decimal(str(estimate["fuel_required"]))
    if plane["fuel"] < fuel:
        raise ActionError("INSUFFICIENT_FUEL", "Not enough fuel for this flight.")
    if visit and (visit["airport_ident"] != game["location"] or visit["departed_at_game_time"] is not None):
        raise ActionError("DATASET_INVALID", "Airport visit does not match the current location.", 503)

    condition = max(Decimal("0"), plane["condition_pct"] - Decimal(str(estimate["condition_loss"])))
    arrival_time = game["game_time"] + estimate["flight_minutes"]
    destroyed = condition == 0
    cursor.execute("""
        UPDATE plane SET fuel = fuel - %s, condition_pct = %s, status = %s,
            total_flight_time = total_flight_time + %s, total_distance_km = total_distance_km + %s
        WHERE game_id = %s
    """, (fuel, condition, "destroyed" if destroyed else "active",
          estimate["flight_minutes"], Decimal(str(estimate["distance_km"])), game["id"]))
    cursor.execute("""
        UPDATE game SET location = %s, game_time = %s, status = %s, end_reason = %s
        WHERE id = %s
    """, (destination_ident, arrival_time, "lost" if destroyed else "active",
          "aircraft_destroyed" if destroyed else None, game["id"]))
    if visit:
        cursor.execute("UPDATE airport_visit SET departed_at_game_time = %s WHERE id = %s",
                       (game["game_time"], visit["id"]))
    else:
        sequence = 1
        cursor.execute("""
            INSERT INTO airport_visit (game_id, airport_ident, sequence_no, arrived_at_game_time, departed_at_game_time)
            VALUES (%s, %s, %s, %s, %s)
        """, (game["id"], game["location"], sequence, game["game_time"], game["game_time"]))
    cursor.execute("""
        INSERT INTO airport_visit (game_id, airport_ident, sequence_no, arrived_at_game_time)
        VALUES (%s, %s, %s, %s)
    """, (game["id"], destination_ident, sequence + 1, arrival_time))
    record_return_lock(cursor, game["id"], game["location"], game["game_time"])
    return {"origin_ident": game["location"], "destination_ident": destination_ident, **estimate}
