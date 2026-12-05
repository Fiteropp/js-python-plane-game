import json
import re

import pymysql
from pymysql.constants.SERVER_STATUS import SERVER_STATUS_IN_TRANS


class ActionError(Exception):
    def __init__(self, code, message, status=409):
        super().__init__(message)
        self.code = code
        self.status = status


def action_request(command_id, command_type, params, expected_version):
    if not isinstance(command_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", command_id):
        raise ActionError("INVALID_COMMAND", "Invalid action identifier.", 400)
    if not isinstance(command_type, str) or not re.fullmatch(r"[a-z_]{1,40}", command_type):
        raise ActionError("INVALID_COMMAND", "Invalid action type.", 400)
    if type(expected_version) is not int or expected_version < 1:
        raise ActionError("INVALID_COMMAND", "Invalid state version.", 400)
    if not isinstance(params, dict):
        raise ActionError("INVALID_COMMAND", "Action parameters must be an object.", 400)
    try:
        return json.dumps({"params": params, "expected_version": expected_version}, sort_keys=True, allow_nan=False)
    except (ValueError, TypeError):
        raise ActionError("INVALID_COMMAND", "Action parameters must contain valid JSON.", 400)


def previous_action(cursor, game_id, command_id, command_type, payload):
    cursor.execute(
        "SELECT command_type, request_payload, response_payload FROM action_log "
        "WHERE game_id = %s AND command_id = %s FOR UPDATE",
        (game_id, command_id),
    )
    previous = cursor.fetchone()
    if previous is None:
        return None
    if previous["command_type"] != command_type or json.loads(previous["request_payload"]) != json.loads(payload):
        raise ActionError("COMMAND_ID_REUSED", "This action identifier was already used for a different request.")
    return json.loads(previous["response_payload"])


def record_action(cursor, game_id, command_id, command_type, payload, response):
    response_json = json.dumps(response, allow_nan=False)
    cursor.execute(
        "INSERT INTO action_log (game_id, command_id, command_type, request_payload, response_payload) "
        "VALUES (%s, %s, %s, %s, %s)",
        (game_id, command_id, command_type, payload, response_json),
    )
    return json.loads(response_json)


def rollback_action(connection):
    try:
        connection.rollback()
    except pymysql.MySQLError:
        if connection.open:
            connection.close()


def save_action(connection, game_id, command_id, command_type, params, expected_version, apply, read_state):
    payload = action_request(command_id, command_type, params, expected_version)
    if connection.server_status & SERVER_STATUS_IN_TRANS:
        raise RuntimeError("Save the action using a connection without an open transaction.")
    try:
        connection.begin()
        with connection.cursor() as cursor:
            cursor.execute("SELECT * FROM game WHERE id = %s FOR UPDATE", (game_id,))
            game = cursor.fetchone()
            if game is None:
                raise ActionError("GAME_NOT_FOUND", "Game session not found.", 404)
            previous = previous_action(cursor, game_id, command_id, command_type, payload)
            if previous is not None:
                connection.rollback()
                return previous
            if game["state_version"] != expected_version:
                raise ActionError("STALE_STATE", "The game has changed. Load its current state before trying again.")
            if game["status"] != "active":
                raise ActionError("GAME_FINISHED", "This game has ended.")

            result = apply(cursor, game, json.loads(payload)["params"])
            cursor.execute("UPDATE game SET state_version = state_version + 1 WHERE id = %s", (game_id,))
            response = {"state": read_state(cursor, game_id), "result": result}
            response = record_action(cursor, game_id, command_id, command_type, payload, response)
        connection.commit()
        return response
    except Exception:
        rollback_action(connection)
        raise
