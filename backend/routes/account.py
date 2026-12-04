from datetime import datetime, timedelta, timezone

import pymysql
from extensions import get_db
from flask import Blueprint, request
from utils.account_keygen import generate_and_hash_key, verify_key

account_bp = Blueprint("account", __name__)

USERNAME_MIN_LEN = 3
USERNAME_MAX_LEN = 40


def _valid_username(username):
    return isinstance(username, str) and USERNAME_MIN_LEN <= len(username.strip()) <= USERNAME_MAX_LEN


@account_bp.post("/check_username")
def check_username():
    username = request.args.get("username")
    if not username:
        return {"error": "username is required"}, 400

    username = username.strip()
    if not _valid_username(username):
        return {
            "error": f"username must be between {USERNAME_MIN_LEN} and {USERNAME_MAX_LEN} characters"
        }, 400

    try:
        db = get_db()
        with db.cursor() as cursor:
            sql = "SELECT username FROM player_account WHERE username=%s"
            cursor.execute(sql, (username,))
            result = cursor.fetchone()

            if result is None:
                return {"available": True, "username": username}, 200

            return {"error": "username already taken"}, 409
    except pymysql.MySQLError:
        return {"error": "database error"}, 500


@account_bp.post("/register_username")
def register_username():
    data = request.get_json(silent=True) or {}
    username = data.get("username")

    if not isinstance(username, str) or not username.strip():
        return {"error": "username is required"}, 400

    username = username.strip()
    if not _valid_username(username):
        return {
            "error": f"username must be between {USERNAME_MIN_LEN} and {USERNAME_MAX_LEN} characters"
        }, 400

    try:
        db = get_db()
        with db.cursor() as cursor:
            sql = "SELECT username FROM player_account WHERE username = %s"
            cursor.execute(sql, (username,))
            if cursor.fetchone() is not None:
                return {"error": "username already taken"}, 409

            secret_hash, plain_key = generate_and_hash_key()
            insert_sql = (
                "INSERT INTO player_account (username, is_active, is_local, secret_key_hash) "
                "VALUES (%s, 1, 0, %s)"
            )
            cursor.execute(insert_sql, (username, secret_hash))

        db.commit()
        return {"username": username, "plain_key": plain_key}, 201
    except pymysql.err.IntegrityError:
        return {"error": "username already taken"}, 409
    except pymysql.MySQLError:
        return {"error": "database error"}, 500


MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 15


@account_bp.post("/recover")
def recover():
    data = request.get_json(silent=True) or {}
    username = data.get("username")
    recovery_key = data.get("recovery_key")

    if not isinstance(username, str) or not username.strip():
        return {"error": "username is required"}, 400
    if not isinstance(recovery_key, str) or not recovery_key.strip():
        return {"error": "recovery_key is required"}, 400

    username = username.strip()
    recovery_key = recovery_key.strip()

    try:
        db = get_db()
        with db.cursor() as cursor:
            cursor.execute(
                "SELECT id, secret_key_hash, is_active, failed_login_count, locked_until "
                "FROM player_account WHERE username = %s",
                (username,),
            )
            account = cursor.fetchone()

            if account is None:
                return {"error": "invalid credentials"}, 401

            if not account["is_active"]:
                return {"error": "account disabled"}, 403

            now = datetime.now(timezone.utc)
            locked_until = account["locked_until"]
            # TIMESTAMP with session tz = UTC returns naive UTC datetimes; treat as UTC.
            if locked_until is not None:
                locked_until_utc = locked_until.replace(tzinfo=timezone.utc)
                if locked_until_utc > now:
                    return {"error": "account locked"}, 423
                # Lockout window has elapsed: give a fresh set of attempts.
                cursor.execute(
                    "UPDATE player_account SET failed_login_count = 0, locked_until = NULL WHERE id = %s",
                    (account["id"],),
                )
                account["failed_login_count"] = 0

            if not verify_key(recovery_key, account["secret_key_hash"]):
                new_count = account["failed_login_count"] + 1
                locked = None
                if new_count >= MAX_FAILED_LOGINS:
                    locked = now + timedelta(minutes=LOCKOUT_MINUTES)
                cursor.execute(
                    "UPDATE player_account SET failed_login_count = %s, locked_until = %s "
                    "WHERE id = %s",
                    (new_count, locked, account["id"]),
                )
                db.commit()
                return {"error": "invalid credentials"}, 401

            cursor.execute(
                "UPDATE player_account SET failed_login_count = 0, locked_until = NULL, "
                "last_login_at = %s WHERE id = %s",
                (now, account["id"]),
            )
        db.commit()
        return {"username": username, "status": "recovered"}, 200
    except pymysql.MySQLError:
        return {"error": "database error"}, 500
