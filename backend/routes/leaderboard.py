import re

import pymysql
from flask import Blueprint, current_app, jsonify, request

from extensions import get_db
from routes.games import _bearer_key, _find_account


leaderboard_bp = Blueprint("leaderboard", __name__)
# Each column shows a pilot's best value across all their eligible saves, so a
# rich save with no reputation no longer hides a pilot's earned reputation.
SORT_COLUMNS = {"money": "best_money", "reputation": "best_reputation", "deliveries": "best_deliveries"}
MAX_OFFSET = 2**31 - 1


def _bounded_int(name, default, minimum, maximum):
    value = request.args.get(name, str(default))
    if not re.fullmatch(r"[0-9]{1,10}", value) or not minimum <= int(value) <= maximum:
        raise ValueError(f"{name} must be an integer from {minimum} to {maximum}.")
    return int(value)


def _entry(row, viewer_id):
    return {
        "rank": row["board_rank"],
        "display_name": row["display_name"],
        "money": float(row["best_money"]),
        "reputation": row["best_reputation"],
        "completed_deliveries": row["best_deliveries"],
        "is_current_player": row["user_id"] == viewer_id,
    }


@leaderboard_bp.get("/leaderboard")
def leaderboard():
    sort = request.args.get("sort", "money")
    score = SORT_COLUMNS.get(sort)
    if score is None:
        return {"error": "sort must be money, reputation, or deliveries."}, 400
    try:
        limit = _bounded_int("limit", 5, 1, 50)
        offset = _bounded_int("offset", 0, 0, MAX_OFFSET)
    except ValueError as error:
        return {"error": str(error)}, 400

    viewer_id = None
    try:
        with get_db().cursor() as cursor:
            player_key = _bearer_key()
            viewer = _find_account(cursor, player_key) if player_key else None
            if viewer:
                viewer_id = viewer["id"]
            # Only the allowlisted score expression is interpolated into SQL.
            cursor.execute(f"""
                WITH delivery_counts AS (
                    SELECT game_id, COUNT(*) AS completed
                    FROM delivery WHERE status = 'completed' GROUP BY game_id
                ), pilot_saves AS (
                    SELECT g.user_id, COALESCE(NULLIF(TRIM(p.display_name), ''), p.username) AS display_name,
                           g.money, g.reputation, COALESCE(d.completed, 0) AS completed
                    FROM game g JOIN player_account p ON p.id = g.user_id
                    LEFT JOIN delivery_counts d ON d.game_id = g.id
                    WHERE p.is_active = 1 AND p.is_local = 0
                ), pilots AS (
                    SELECT user_id, MAX(display_name) AS display_name,
                           MAX(money) AS best_money, MAX(reputation) AS best_reputation,
                           MAX(completed) AS best_deliveries
                    FROM pilot_saves GROUP BY user_id
                ), ranked AS (
                    SELECT user_id, display_name, best_money, best_reputation, best_deliveries,
                           ROW_NUMBER() OVER (ORDER BY {score} DESC, user_id) AS board_rank
                    FROM pilots
                )
                SELECT user_id, display_name, best_money, best_reputation, best_deliveries, board_rank
                FROM ranked
                WHERE (board_rank > %s AND board_rank <= %s) OR user_id = %s
                ORDER BY board_rank
            """, (offset, offset + limit + 1, viewer_id))
            rows = cursor.fetchall()
    except pymysql.MySQLError:
        current_app.logger.exception("Failed to load leaderboard")
        return {"error": "Leaderboard is temporarily unavailable."}, 503

    page_end = offset + limit
    entries = [_entry(row, viewer_id) for row in rows if offset < row["board_rank"] <= page_end]
    own_row = next((row for row in rows if row["user_id"] == viewer_id), None)
    has_more = any(row["board_rank"] == page_end + 1 for row in rows)
    response = jsonify({
        "sort": sort,
        "offset": offset,
        "limit": limit,
        "entries": entries,
        "current_player": _entry(own_row, viewer_id) if own_row else None,
        "next_offset": page_end if has_more and page_end <= MAX_OFFSET else None,
    })
    response.headers["Cache-Control"] = "private, no-store"
    return response
