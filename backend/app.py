import os

import pymysql
from dotenv import load_dotenv
from flask import Flask, g, jsonify, request

from utils.account_keygen import generate_and_hash_key

load_dotenv()

app = Flask(__name__, static_folder="../frontend", static_url_path="")

def get_db():
    if "db" not in g:
        g.db = pymysql.connect(
            host=os.getenv("DB_HOST", "127.0.0.1"),
            port=int(os.getenv("DB_PORT", 3306)),
            user=os.getenv("DB_USER", "dev"),
            password=os.getenv("DB_PASSWORD", "devpassword"),
            database=os.getenv("DB_NAME", "myapp"),
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=False,
        )
    return g.db


@app.teardown_appcontext
def close_db(error=None):
    db = g.pop("db", None)
    if db is not None:
        try:
            if error is not None and db.open:
                db.rollback()
            if db.open:
                db.close()
        except pymysql.err.Error:
            pass

@app.get("/")
def index():
    return app.send_static_file("index.html")

@app.get("/api/health")
def health():
    try:
        conn = get_db()
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
        conn.close()
        return jsonify({"status": "ok", "database": "connected"})
    except Exception as e:
        return jsonify({"status": "error", "detail": str(e)}), 503



@app.post("/api/account/check_username")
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



@app.post("/api/account/register_username")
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



if __name__ == "__main__":
    # host="0.0.0.0" is required so Flask is reachable outside the Docker container
    app.run(host="0.0.0.0", port=5000, debug=True)
