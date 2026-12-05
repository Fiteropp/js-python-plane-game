import math
import uuid

import pymysql
from flask import Blueprint

from extensions import get_db
from flight_fuel_calc.flight_distance import Calculate_dist, Fuel_consumption

airports_bp = Blueprint("airports", __name__)


def read_airports(cursor):
    cursor.execute("""
        SELECT a.ident, a.name, a.latitude_deg, a.longitude_deg, p.is_active
        FROM airport a
        JOIN playable_airport p ON p.airport_ident = a.ident
        WHERE a.latitude_deg BETWEEN -90 AND 90
          AND a.longitude_deg BETWEEN -180 AND 180
        ORDER BY a.name, a.ident
    """)
    return cursor.fetchall()


@airports_bp.get("/airports")
def airports():
    try:
        with get_db().cursor() as cursor:
            rows = read_airports(cursor)
        for row in rows:
            row["latitude_deg"] = float(row["latitude_deg"])
            row["longitude_deg"] = float(row["longitude_deg"])
        return {"airports": rows}
    except pymysql.MySQLError:
        return {"error": "Airport database is unavailable."}, 503


@airports_bp.get("/v1/games/<game_id>/routes")
def routes(game_id):
    try:
        game_id = str(uuid.UUID(game_id))
    except ValueError:
        return {"error": "Invalid game id."}, 400

    try:
        with get_db().cursor() as cursor:
            cursor.execute("""
                SELECT g.location, g.game_time, g.state_version, g.status,
                       p.fuel, p.fuel_capacity, p.fuel_burn_per_km,
                       p.condition_pct, p.speed_kmh, p.status AS plane_status
                FROM game g JOIN plane p ON p.game_id = g.id
                WHERE g.id = %s
            """, (game_id,))
            game = cursor.fetchone()
            if game is None:
                return {"error": "Game session not found."}, 404
            rows = read_airports(cursor)
            cursor.execute("SELECT * FROM airport_access WHERE game_id = %s", (game_id,))
            access = {row["airport_ident"]: row for row in cursor.fetchall()}
            cursor.execute("SELECT COALESCE(MAX(sequence_no), 0) AS visit_seq FROM airport_visit WHERE game_id = %s", (game_id,))
            visit_seq = cursor.fetchone()["visit_seq"]

        origin = next((row for row in rows if row["ident"] == game["location"]), None)
        if origin is None or float(game["speed_kmh"]) <= 0:
            return {"error": "Current airport or aircraft data is incomplete."}, 503
        destinations = []
        for airport in rows:
            if airport["ident"] == game["location"]:
                continue
            distance = Calculate_dist(origin, airport).dist()
            if distance > 800:
                continue
            blocked = []
            if distance < 50:
                blocked.append("OUT_OF_RANGE")
            if not airport["is_active"]:
                blocked.append("AIRPORT_UNAVAILABLE")
            if game["status"] != "active":
                blocked.append("GAME_FINISHED")
            condition = float(game["condition_pct"])
            if condition <= 0 or game["plane_status"] != "active":
                blocked.append("AIRCRAFT_DESTROYED")
            lock = access.get(airport["ident"])
            locked = False
            if lock and lock["is_locked"]:
                until = lock["locked_until_game_time"]
                visit = lock["unlock_at_visit_seq"]
                locked = ((until is None and visit is None)
                          or (until is not None and until > game["game_time"])
                          or (visit is not None and visit > visit_seq))
            if locked:
                blocked.append("AIRPORT_LOCKED")
            estimate = Fuel_consumption(
                origin, airport, float(game["fuel"]), float(game["fuel_capacity"]),
                float(game["fuel_burn_per_km"]), max(condition, 0.01),
                normal_speed=float(game["speed_kmh"]),
                damaged_speed=float(game["speed_kmh"]) * 0.8,
            ).fuel()
            if not estimate["can_depart"]:
                blocked.append("INSUFFICIENT_FUEL")
            wear = math.floor((1 + distance / 200) * 100 + 0.5) / 100
            destinations.append({
                "destination_ident": airport["ident"], "name": airport["name"],
                "distance_km": distance, "fuel_required": estimate["fuel_required"],
                "condition_loss": wear, "flight_minutes": math.ceil(distance / estimate["speed"] * 60),
                "would_destroy": wear >= condition, "blocked_by": blocked,
                "locked_until_game_time": lock["locked_until_game_time"] if locked else None,
                "lock_reason": lock["lock_reason"] if locked else None,
            })
        return {"state_version": game["state_version"], "routes": destinations}
    except pymysql.MySQLError:
        return {"error": "Route database is unavailable."}, 503
