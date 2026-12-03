import pymysql
from extensions import get_db
from flask import Blueprint, request
from utils.account_keygen import generate_and_hash_key

account_bp = Blueprint("account", __name__)


@account_bp.post("/check_username")
def check_username():
    username = request.args.get("username")
    if not username:
        return {"error": "username is required"}, 400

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
