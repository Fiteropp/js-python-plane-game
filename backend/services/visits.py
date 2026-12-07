def read_visit_history(cursor, game_id):
    cursor.execute("""
        SELECT airport_ident, sequence_no, arrived_at_game_time, departed_at_game_time
        FROM airport_visit WHERE game_id = %s ORDER BY sequence_no
    """, (game_id,))
    return cursor.fetchall()


def read_last_departures(cursor, game_id):
    cursor.execute("""
        SELECT airport_ident, MAX(departed_at_game_time) AS departed_at_game_time
        FROM airport_visit WHERE game_id = %s AND departed_at_game_time IS NOT NULL
        GROUP BY airport_ident ORDER BY airport_ident
    """, (game_id,))
    return {row["airport_ident"]: row["departed_at_game_time"] for row in cursor.fetchall()}
