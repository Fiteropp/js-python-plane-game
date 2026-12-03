from flask import Blueprint, jsonify

from extensions import get_db

health_bp = Blueprint("health", __name__)


@health_bp.get("/health")
def health():
    try:
        conn = get_db()
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
        conn.close()
        return jsonify({"status": "ok", "database": "connected"})
    except Exception as e:
        return jsonify({"status": "error", "detail": str(e)}), 503
