from services.visits import read_last_departures

RETURN_DELAY = 120


def read_airport_access(cursor, game_id):
    cursor.execute("SELECT * FROM airport_access WHERE game_id = %s", (game_id,))
    access = {row["airport_ident"]: row for row in cursor.fetchall()}
    for ident, departure in read_last_departures(cursor, game_id).items():
        until = departure + RETURN_DELAY
        lock = access.get(ident)
        if not lock or not lock["is_locked"]:
            access[ident] = {"airport_ident": ident, "is_locked": True,
                "locked_until_game_time": until, "unlock_at_visit_seq": None,
                "lock_reason": "Recent departure"}
        elif lock["locked_until_game_time"] is not None:
            lock["locked_until_game_time"] = max(until, lock["locked_until_game_time"])
    return access


def record_return_lock(cursor, game_id, airport_ident, departure_time):
    cursor.execute("""
        INSERT INTO airport_access (game_id, airport_ident, is_locked, locked_until_game_time, lock_reason)
        VALUES (%s, %s, 1, %s, 'Recent departure')
        ON DUPLICATE KEY UPDATE is_locked = 1,
            locked_until_game_time = VALUES(locked_until_game_time),
            unlock_at_visit_seq = NULL, lock_reason = 'Recent departure'
    """, (game_id, airport_ident, departure_time + RETURN_DELAY))
