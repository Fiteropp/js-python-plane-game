import hashlib
import re
import secrets
import uuid
from decimal import Decimal

import pymysql
from extensions import get_db
from flask import Blueprint, current_app, jsonify, request
from services.actions import ActionError, action_request, previous_action, record_action, rollback_action, save_action
from services.flights import fly

games_bp = Blueprint("games", __name__)

STARTING_AIRPORT = "EFHK"
STARTING_MONEY = Decimal("10000.00")
STARTING_REPUTATION = 0
STARTER_AIRCRAFT_CODE = "starter-c172"
DEFAULT_GAME_NAME = "New game"
STARTER_AIRCRAFT = {
    "name": "Cessna 172",
    "manufacturer": "Cessna",
    "description": "Reliable single-engine starter aircraft.",
    "cargo_capacity": 250,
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
        SELECT g.id, g.name, g.location, a.name AS location_name,
               g.money, g.reputation, g.status, g.state_version, g.game_time, p.name AS aircraft_name,
               pm.code AS aircraft_model, p.fuel, p.fuel_capacity,
               p.condition_pct AS aircraft_condition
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
        SELECT id, origin_ident, destination_ident, status, reward_money,
               reward_reputation, deadline_game_time
        FROM delivery
        WHERE game_id = %s AND status = 'active'
        ORDER BY id DESC
        LIMIT 1
        """,
        (game_id,),
    )
    delivery = cursor.fetchone()

    return {
        "id": game["id"],
        "name": game["name"],
        "location": {
            "ident": game["location"],
            "name": game["location_name"],
        },
        "money": float(game["money"]),
        "reputation": game["reputation"],
        "fuel": float(game["fuel"]),
        "fuel_capacity": float(game["fuel_capacity"]),
        "aircraft": {
            "name": game["aircraft_name"],
            "model": game["aircraft_model"],
        },
        "aircraft_condition": float(game["aircraft_condition"]),
        "active_delivery": (
            {
                "id": delivery["id"],
                "origin": delivery["origin_ident"],
                "destination": delivery["destination_ident"],
                "status": delivery["status"],
                "reward_money": float(delivery["reward_money"]),
                "reward_reputation": delivery["reward_reputation"],
                "deadline_game_time": delivery["deadline_game_time"],
            }
            if delivery
            else None
        ),
        "status": game["status"],
        "state_version": game["state_version"],
        "game_time": game["game_time"],
    }


def _ensure_session_catalog(cursor):
    aircraft = STARTER_AIRCRAFT
    cursor.execute(
        """
        INSERT INTO plane_model (
            code, name, manufacturer, description, base_cargo_capacity,
            base_fuel_capacity, base_speed_kmh, base_fuel_burn_per_km,
            base_condition_pct, purchase_price, repair_cost_per_point,
            maintenance_interval_game_time, upgrade_slots, active
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 100.00, 0.00, %s, %s, %s, 1)
        ON DUPLICATE KEY UPDATE active = 1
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
    cursor.execute(
        """
        INSERT INTO playable_airport (
            airport_ident, fuel_buy_price, fuel_sell_price, today_date,
            week_start_date, is_active
        ) VALUES (
            %s, 2.5000, 1.5000, CURRENT_DATE(),
            DATE_SUB(CURRENT_DATE(), INTERVAL WEEKDAY(CURRENT_DATE()) DAY), 1
        )
        ON DUPLICATE KEY UPDATE is_active = 1
        """,
        (STARTING_AIRPORT,),
    )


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

    unknown_fields = set(data) - {"username"}
    if unknown_fields:
        return jsonify({"error": "unsupported request fields", "fields": sorted(unknown_fields)}), 400

    command_id = request.headers.get("Idempotency-Key")
    if command_id is not None:
        try:
            command_id = str(uuid.UUID(command_id))
        except ValueError:
            return jsonify({"error": "Idempotency-Key must be a UUID"}), 400
    game_id = command_id or str(uuid.uuid4())
    payload = action_request(game_id, "create_game", {"username": username}, 1)
    account_username = f"local-{game_id.replace('-', '')}"
    account_secret_hash = hashlib.sha256(secrets.token_bytes(32)).hexdigest()
    game_name = username or DEFAULT_GAME_NAME

    conn = None
    try:
        conn = get_db()
        conn.begin()
        with conn.cursor() as cursor:
            cursor.execute("SELECT id FROM game WHERE id = %s FOR UPDATE", (game_id,))
            if cursor.fetchone() is not None:
                previous = previous_action(cursor, game_id, game_id, "create_game", payload)
                if previous is None:
                    raise ActionError("COMMAND_ID_REUSED", "This game identifier is already in use.")
                conn.rollback()
                return jsonify(previous), 201
            _ensure_session_catalog(cursor)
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

            cursor.execute(
                """
                INSERT INTO player_account
                    (username, display_name, secret_key_hash, is_active, is_local)
                VALUES (%s, %s, %s, 1, 1)
                """,
                (account_username, username or "Local player", account_secret_hash),
            )
            user_id = cursor.lastrowid

            cursor.execute(
                """
                INSERT INTO game (id, user_id, name, location, money, reputation, status)
                VALUES (%s, %s, %s, %s, %s, %s, 'active')
                """,
                (
                    game_id,
                    user_id,
                    game_name,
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

            state = _session_state(cursor, game_id)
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


@games_bp.get("/games/<game_id>")
def get_game(game_id):
    try:
        parsed_id = uuid.UUID(game_id)
    except (ValueError, AttributeError):
        return jsonify({"error": "invalid game session id"}), 400
    canonical_id = str(parsed_id)
    if game_id.lower() != canonical_id:
        return jsonify({"error": "invalid game session id"}), 400

    try:
        conn = get_db()
        with conn.cursor() as cursor:
            state = _session_state(cursor, canonical_id)
        if state is None:
            return jsonify({"error": "game session not found"}), 404
        return jsonify(state)
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to retrieve game session %s", canonical_id)
        return jsonify({"error": "database error while retrieving game session"}), 503


@games_bp.post("/games/<game_id>/commands")
def game_command(game_id):
    try:
        game_id = str(uuid.UUID(game_id))
    except ValueError:
        return {"error": "Invalid game id."}, 400
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or set(data) != {"command_id", "type", "params", "expected_version"}:
        return {"error": "Command requires command_id, type, params and expected_version."}, 400
    if data["type"] != "fly":
        return {"error": "Unsupported command type."}, 400
    params = data["params"]
    if (not isinstance(params, dict) or set(params) != {"destination_ident"}
            or not isinstance(params["destination_ident"], str)
            or not re.fullmatch(r"[A-Za-z0-9_-]{1,8}", params["destination_ident"])):
        return {"error": "A valid destination_ident is required."}, 400
    try:
        response = save_action(
            get_db(), game_id, data["command_id"], data["type"], params,
            data["expected_version"], fly, _session_state,
        )
        return jsonify(response)
    except ActionError as error:
        return {"error": str(error), "code": error.code}, error.status
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to save flight")
        return {"error": "Flight could not be saved. Please retry.", "code": "STORAGE_UNAVAILABLE"}, 503
