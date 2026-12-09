import uuid

import pymysql
from flask import Blueprint

from extensions import get_db
from routes.games import _authorize_game
from services.actions import ActionError
from services.flights import MAX_FLIGHT_DISTANCE_KM, MIN_FLIGHT_DISTANCE_KM, airport_locked, flight_estimate
from services.restrictions import read_airport_access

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
            _authorize_game(cursor, game_id)
            cursor.execute("""
                SELECT g.location, g.game_time, g.state_version, g.status,
                       p.fuel, p.fuel_capacity, p.fuel_burn_per_km,
                       p.condition_pct, p.speed_kmh, p.status AS plane_status,
                       (SELECT d.destination_ident FROM delivery d
                        WHERE d.game_id = g.id AND d.status = 'active'
                        ORDER BY d.id DESC LIMIT 1) AS delivery_destination
                FROM game g JOIN plane p ON p.game_id = g.id
                WHERE g.id = %s
            """, (game_id,))
            game = cursor.fetchone()
            if game is None:
                return {"error": "Game session not found."}, 404
            rows = list(read_airports(cursor))
            objective = game.get("delivery_destination")
            if objective and not any(row["ident"] == objective for row in rows):
                cursor.execute("""
                    SELECT ident, name, latitude_deg, longitude_deg, 0 AS is_active
                    FROM airport WHERE ident = %s
                      AND latitude_deg BETWEEN -90 AND 90 AND longitude_deg BETWEEN -180 AND 180
                """, (objective,))
                destination = cursor.fetchone()
                if destination:
                    rows.append(destination)
            access = read_airport_access(cursor, game_id)
            cursor.execute("SELECT COALESCE(MAX(sequence_no), 0) AS visit_seq FROM airport_visit WHERE game_id = %s", (game_id,))
            visit_seq = cursor.fetchone()["visit_seq"]

        origin = next((row for row in rows if row["ident"] == game["location"]), None)
        if origin is None or float(game["speed_kmh"]) <= 0:
            return {"error": "Current airport or aircraft data is incomplete."}, 503
        destinations = []
        for airport in rows:
            if airport["ident"] == game["location"]:
                continue
            estimate = flight_estimate(origin, airport, game)
            distance = estimate["distance_km"]
            if distance > MAX_FLIGHT_DISTANCE_KM and airport["ident"] != objective:
                continue
            blocked = []
            if not MIN_FLIGHT_DISTANCE_KM <= distance <= MAX_FLIGHT_DISTANCE_KM:
                blocked.append("OUT_OF_RANGE")
            if not airport["is_active"]:
                blocked.append("AIRPORT_UNAVAILABLE")
            if game["status"] != "active":
                blocked.append("GAME_FINISHED")
            condition = float(game["condition_pct"])
            if condition <= 0 or game["plane_status"] == "destroyed":
                blocked.append("AIRCRAFT_DESTROYED")
            elif game["plane_status"] != "active":
                blocked.append("AIRCRAFT_UNAVAILABLE")
            lock = access.get(airport["ident"])
            locked = airport_locked(lock, game["game_time"], visit_seq)
            if locked:
                blocked.append("AIRPORT_LOCKED")
            if float(game["fuel"]) < estimate["fuel_required"]:
                blocked.append("INSUFFICIENT_FUEL")
            destinations.append({
                "destination_ident": airport["ident"], "name": airport["name"],
                **estimate, "blocked_by": blocked,
                "locked_until_game_time": lock["locked_until_game_time"] if locked else None,
                "lock_reason": lock["lock_reason"] if locked else None,
                "remaining_minutes": max(0, lock["locked_until_game_time"] - game["game_time"])
                    if locked and lock["locked_until_game_time"] is not None else None,
            })
        temporary = [route for route in destinations if route["blocked_by"] == ["AIRPORT_LOCKED"]
                     and route["remaining_minutes"] is not None]
        next_unlock = min((route["locked_until_game_time"] for route in temporary), default=None)
        return {"state_version": game["state_version"], "routes": destinations,
                "can_wait": game["status"] == "active", "next_unlock_game_time": next_unlock}
    except ActionError as error:
        return {"error": str(error), "code": error.code}, error.status
    except pymysql.MySQLError:
        return {"error": "Route database is unavailable."}, 503
