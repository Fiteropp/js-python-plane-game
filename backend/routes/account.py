import re
from datetime import datetime, timedelta, timezone

import pymysql
from extensions import get_db
from flask import Blueprint, request
from utils.account_keygen import (
    generate_and_hash_key,
    key_prefix,
    normalise_key,
    verify_key as key_matches,
)

account_bp = Blueprint("account", __name__)

USERNAME_MIN_LEN = 3
USERNAME_MAX_LEN = 20
USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9_]{3,20}$")

MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 15

ACCOUNT_COLUMNS = (
    "id, username, display_name, secret_key_hash, is_active, "
    "failed_login_count, locked_until, last_login_at"
)


def _valid_username(username):
    return isinstance(username, str) and USERNAME_PATTERN.fullmatch(username.strip()) is not None


def _find_account_by_key(cursor, player_key):
    """Find the account matching a recovery key, narrowed by its stored prefix."""
    key = normalise_key(player_key)
    if not key:
        return None
    # Old accounts may predate the prefix column; NULL falls back to a full scan.
    cursor.execute(
        f"SELECT {ACCOUNT_COLUMNS} FROM player_account "
        "WHERE is_active = 1 AND (secret_key_prefix = %s OR secret_key_prefix IS NULL)",
        (key_prefix(key),),
    )
    for account in cursor.fetchall():
        if key_matches(key, account["secret_key_hash"]):
            return account
    return None


def _account_for_key(cursor, player_key, username=None):
    """Return the active account whose stored hash matches *player_key*."""
    if not isinstance(player_key, str) or not player_key.strip():
        return None

    if not username:
        return _find_account_by_key(cursor, player_key)

    cursor.execute(
        f"SELECT {ACCOUNT_COLUMNS} FROM player_account WHERE username = %s",
        (username,),
    )
    account = cursor.fetchone()
    if account is None or not account["is_active"]:
        return None
    if key_matches(player_key, account["secret_key_hash"]):
        return account
    return None


def _locked(account, now):
    locked_until = account.get("locked_until")
    if locked_until is None:
        return False
    # TIMESTAMP with session tz = UTC returns naive UTC datetimes; treat as UTC.
    return locked_until.replace(tzinfo=timezone.utc) > now


def _record_success(db, cursor, account, now):
    cursor.execute(
        "UPDATE player_account SET failed_login_count = 0, locked_until = NULL, "
        "last_login_at = %s WHERE id = %s",
        (now, account["id"]),
    )
    db.commit()


def _record_failure(db, cursor, account, now):
    new_count = account["failed_login_count"] + 1
    locked = now + timedelta(minutes=LOCKOUT_MINUTES) if new_count >= MAX_FAILED_LOGINS else None
    cursor.execute(
        "UPDATE player_account SET failed_login_count = %s, locked_until = %s WHERE id = %s",
        (new_count, locked, account["id"]),
    )
    db.commit()


@account_bp.route("/check_username", methods=["GET", "POST"])
def check_username():
    data = request.get_json(silent=True) or {}
    username = request.args.get("username") or data.get("username")
    if not username:
        return {"error": "username is required"}, 400

    username = username.strip()
    if not _valid_username(username):
        return {
            "error": f"username must be {USERNAME_MIN_LEN}-{USERNAME_MAX_LEN} characters "
                     "using letters, numbers and underscores"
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

    if not _valid_username(username):
        return {
            "error": f"username must be {USERNAME_MIN_LEN}-{USERNAME_MAX_LEN} characters "
                     "using letters, numbers and underscores"
        }, 400

    username = username.strip()

    try:
        db = get_db()
        with db.cursor() as cursor:
            sql = "SELECT username FROM player_account WHERE username = %s"
            cursor.execute(sql, (username,))
            if cursor.fetchone() is not None:
                return {"error": "username already taken"}, 409

            secret_hash, plain_key = generate_and_hash_key()
            insert_sql = (
                "INSERT INTO player_account "
                "(username, is_active, is_local, secret_key_hash, secret_key_prefix) "
                "VALUES (%s, 1, 0, %s, %s)"
            )
            cursor.execute(insert_sql, (username, secret_hash, key_prefix(plain_key)))

        db.commit()
        return {"username": username, "plain_key": plain_key}, 201
    except pymysql.err.IntegrityError:
        return {"error": "username already taken"}, 409
    except pymysql.MySQLError:
        return {"error": "database error"}, 500


@account_bp.post("/verify_key")
def verify_key():
    """Verify a recovery key and return the matching pilot.

    The Penpot claim screen only asks for the key, so username is optional. It
    is accepted when known to avoid scanning every account.
    """
    data = request.get_json(silent=True) or {}
    player_key = data.get("player_key") or data.get("recovery_key")
    username = data.get("username")

    if not isinstance(player_key, str) or not player_key.strip():
        return {"error": "player_key is required"}, 400
    if username is not None and not isinstance(username, str):
        return {"error": "username must be a string"}, 400

    username = username.strip() if username else None
    now = datetime.now(timezone.utc)

    try:
        db = get_db()
        with db.cursor() as cursor:
            if username:
                cursor.execute(
                    f"SELECT {ACCOUNT_COLUMNS} FROM player_account WHERE username = %s",
                    (username,),
                )
                account = cursor.fetchone()
                if account is None or not account["is_active"]:
                    return {"error": "invalid credentials"}, 401
                if _locked(account, now):
                    return {"error": "account locked"}, 423
                if not key_matches(player_key, account["secret_key_hash"]):
                    _record_failure(db, cursor, account, now)
                    return {"error": "invalid credentials"}, 401
            else:
                account = _find_account_by_key(cursor, player_key)
                if account is None:
                    return {"error": "invalid credentials"}, 401
                if _locked(account, now):
                    return {"error": "account locked"}, 423

            _record_success(db, cursor, account, now)
            return {
                "username": account["username"],
                "display_name": account["display_name"],
                "status": "verified",
            }, 200
    except pymysql.MySQLError:
        return {"error": "database error"}, 500


@account_bp.get("/me")
def me():
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer ") or not auth_header[7:].strip():
        return {"error": "UNAUTHENTICATED", "message": "Missing player key"}, 401

    try:
        db = get_db()
        with db.cursor() as cursor:
            account = _account_for_key(cursor, auth_header[7:])
            if account is None:
                return {"error": "UNAUTHENTICATED", "message": "Invalid player key"}, 401
            cursor.execute(
                "SELECT id, username, display_name, is_local, created_at, last_login_at, "
                "secret_key_rotated_at "
                "FROM player_account WHERE id = %s",
                (account["id"],),
            )
            row = cursor.fetchone()
            # Aggregate the pilot's flights for the pilot profile screen.
            cursor.execute(
                "SELECT COUNT(*) AS games, "
                "COALESCE(SUM(g.status = 'won'), 0) AS games_won, "
                "COALESCE(SUM(g.status = 'lost'), 0) AS games_lost, "
                "COALESCE(SUM(g.status = 'active'), 0) AS games_active, "
                "COALESCE(SUM(p.total_distance_km), 0) AS total_distance_km, "
                "COALESCE(SUM(p.total_flight_time), 0) AS total_flight_time, "
                "COALESCE(SUM(g.cumulative_income), 0) AS total_income "
                "FROM game AS g "
                "LEFT JOIN plane AS p ON p.game_id = g.id "
                "WHERE g.user_id = %s",
                (account["id"],),
            )
            stats = cursor.fetchone() or {}
            cursor.execute(
                "SELECT MAX(reputation) AS best_reputation "
                "FROM game WHERE user_id = %s",
                (account["id"],),
            )
            best = cursor.fetchone() or {}
        return {
            "id": row["id"],
            "username": row["username"],
            "display_name": row["display_name"],
            "is_local": bool(row["is_local"]),
            "created_at": row["created_at"].isoformat() if row["created_at"] else None,
            "last_login_at": row["last_login_at"].isoformat() if row["last_login_at"] else None,
            "key_rotated_at": row["secret_key_rotated_at"].isoformat()
            if row["secret_key_rotated_at"] else None,
            "stats": {
                "games": int(stats.get("games") or 0),
                "games_won": int(stats.get("games_won") or 0),
                "games_lost": int(stats.get("games_lost") or 0),
                "games_active": int(stats.get("games_active") or 0),
                "total_distance_km": float(stats.get("total_distance_km") or 0),
                "total_flight_time": int(stats.get("total_flight_time") or 0),
                "total_income": float(stats.get("total_income") or 0),
                "best_reputation": int(best.get("best_reputation") or 0),
            },
        }, 200
    except pymysql.MySQLError:
        return {"error": "database error"}, 500


@account_bp.post("/rotate_key")
def rotate_key():
    """Issue a fresh recovery key for the authenticated pilot.

    This works while the current key is still in hand: the caller proves
    ownership with the bearer key, the old key stops working immediately, and
    the new plaintext key is returned once. It cannot restore a *lost* key —
    only the stored hash exists, so the UI is explicit about that.
    """
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer ") or not auth_header[7:].strip():
        return {"error": "UNAUTHENTICATED", "message": "Missing player key"}, 401

    try:
        db = get_db()
        with db.cursor() as cursor:
            account = _account_for_key(cursor, auth_header[7:])
            if account is None:
                return {"error": "UNAUTHENTICATED", "message": "Invalid player key"}, 401
            if not account["is_active"]:
                return {"error": "account disabled"}, 403

            secret_hash, plain_key = generate_and_hash_key()
            now = datetime.now(timezone.utc)
            cursor.execute(
                "UPDATE player_account SET secret_key_hash = %s, secret_key_prefix = %s, "
                "secret_key_rotated_at = %s, failed_login_count = 0, locked_until = NULL "
                "WHERE id = %s",
                (secret_hash, key_prefix(plain_key), now, account["id"]),
            )
        db.commit()
        return {
            "username": account["username"],
            "plain_key": plain_key,
            "rotated_at": now.isoformat(),
        }, 200
    except pymysql.MySQLError:
        return {"error": "database error"}, 500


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

            if not key_matches(recovery_key, account["secret_key_hash"]):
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
