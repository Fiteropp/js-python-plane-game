import uuid
from unittest.mock import patch

import pymysql
from tests.test_actions import GameTestCase


class ReturnRestrictionTests(GameTestCase):
    def setUp(self):
        super().setUp()
        self.sql("""INSERT INTO playable_airport
            (airport_ident, fuel_buy_price, fuel_sell_price, today_date, week_start_date)
            VALUES ('EETN', 2, 1, CURRENT_DATE(), CURRENT_DATE()) ON DUPLICATE KEY UPDATE is_active=1""")
        self.url = "/api/v1/games/" + self.game_id

    def sql(self, query, params=()):
        connection = pymysql.connect(**self.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute(query, params)
                rows = cursor.fetchall() if cursor.description else []
            connection.commit()
            return rows
        finally:
            connection.close()

    def command(self, kind, params, version, command_id=None):
        return self.client.post(self.url + "/commands", json={"command_id": command_id or str(uuid.uuid4()),
            "expected_version": version, "type": kind, "params": params})

    def depart(self):
        response = self.command("fly", {"destination_ident": "EETN"}, 1)
        self.assertEqual(response.status_code, 200, response.json)
        return response

    def test_exact_unlock_and_only_destination_locked(self):
        self.assertEqual(self.state()["airport_access"], [])
        self.depart()
        preview = self.client.get(self.url + "/routes").json
        self.assertTrue(preview["can_wait"])
        self.assertEqual(preview["next_unlock_game_time"], 120)
        route = preview["routes"][0]
        self.assertEqual(route["blocked_by"], ["AIRPORT_LOCKED"])
        self.assertEqual(route["remaining_minutes"], 62)
        before = self.state()
        blocked = self.command("fly", {"destination_ident": "EFHK"}, 2)
        self.assertEqual(blocked.status_code, 409)
        self.assertEqual(blocked.json["code"], "AIRPORT_LOCKED")
        self.assertEqual(self.state(), before)
        self.assertEqual(self.command("wait", {"minutes": 61}, 2).status_code, 200)
        self.assertEqual(self.command("fly", {"destination_ident": "EFHK"}, 3).status_code, 409)
        self.assertEqual(self.command("wait", {"minutes": 1}, 3).status_code, 200)
        self.assertEqual(self.state()["airport_access"], [])
        route = self.client.get(self.url + "/routes").json["routes"][0]
        self.assertEqual(route["blocked_by"], [])
        self.assertEqual(self.command("fly", {"destination_ident": "EFHK"}, 4).status_code, 200)
        self.assertEqual(self.state()["status"], "active")

    def test_history_prevents_bypass_if_lock_row_missing(self):
        self.depart()
        self.sql("DELETE FROM airport_access WHERE game_id=%s", (self.game_id,))
        response = self.command("fly", {"destination_ident": "EFHK"}, 2)
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json["code"], "AIRPORT_LOCKED")
        self.assertEqual(self.state()["airport_access"][0]["locked_until_game_time"], 120)
        self.assertEqual(self.client.get(self.url + "/routes").json["routes"][0]["locked_until_game_time"], 120)

    def test_retry_does_not_extend_lock(self):
        command_id = str(uuid.uuid4())
        response = self.command("fly", {"destination_ident": "EETN"}, 1, command_id)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.command("wait", {"minutes": 20}, 2).status_code, 200)
        self.assertEqual(self.command("fly", {"destination_ident": "EETN"}, 1, command_id).json, response.json)
        self.assertEqual(self.state()["airport_access"][0]["locked_until_game_time"], 120)
        self.assertEqual(self.state()["game_time"], 78)

    def test_new_departure_restarts_timer(self):
        self.depart()
        self.command("wait", {"minutes": 62}, 2)
        self.assertEqual(self.command("fly", {"destination_ident": "EFHK"}, 3).status_code, 200)
        self.command("wait", {"minutes": 62}, 4)
        self.assertEqual(self.command("fly", {"destination_ident": "EETN"}, 5).status_code, 200)
        self.assertEqual(self.state()["airport_access"][0]["locked_until_game_time"], 360)

    def test_locks_are_isolated_between_sessions(self):
        self.depart()
        response = self.client.post("/api/v1/games", json={}, headers={"Idempotency-Key": str(uuid.uuid4())})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["airport_access"], [])
        other = self.client.get("/api/v1/games/" + response.json["id"] + "/routes")
        self.assertEqual(other.json["routes"][0]["blocked_by"], [])

    def test_failed_flight_does_not_create_lock(self):
        before = self.state()
        with patch("services.actions.record_action", side_effect=pymysql.OperationalError("Storage failed")):
            with self.assertLogs("app", level="ERROR"):
                response = self.command("fly", {"destination_ident": "EETN"}, 1)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.state(), before)
        self.assertFalse(self.sql("SELECT * FROM airport_access WHERE game_id=%s", (self.game_id,)))
