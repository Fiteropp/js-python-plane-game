import uuid
from unittest.mock import patch

import pymysql
from app import create_app
from tests.test_actions import GameTestCase


class VisitTests(GameTestCase):
    def setUp(self):
        super().setUp()
        self.url = "/api/v1/games/" + self.game_id + "/visits"
        connection = pymysql.connect(**self.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute("""
                    INSERT INTO playable_airport (airport_ident, fuel_buy_price, fuel_sell_price, today_date, week_start_date)
                    VALUES ('EETN', 2, 1, CURRENT_DATE(), CURRENT_DATE())
                    ON DUPLICATE KEY UPDATE is_active = 1
                """)
            connection.commit()
        finally:
            connection.close()

    def history(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.json)
        return response.json

    def fly(self, destination, version, command_id=None):
        return self.client.post("/api/v1/games/" + self.game_id + "/commands", json={
            "command_id": command_id or str(uuid.uuid4()), "expected_version": version,
            "type": "fly", "params": {"destination_ident": destination},
        })

    def test_initial_visit_and_read_only_history(self):
        before = self.state()
        history = self.history()
        self.assertEqual(history["game_id"], self.game_id)
        self.assertEqual(history["last_departures"], {})
        self.assertEqual(history["visits"], [{"airport_ident": "EFHK", "sequence_no": 1,
            "arrived_at_game_time": 0, "departed_at_game_time": None}])
        self.assertEqual(self.history(), history)
        self.assertEqual(self.state(), before)

    def test_arrivals_departures_and_return_order(self):
        command = str(uuid.uuid4())
        first = self.fly("EETN", 1, command)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(self.fly("EETN", 1, command).json, first.json)
        self.assertEqual(self.client.post("/api/v1/games/" + self.game_id + "/commands", json={
            "command_id": str(uuid.uuid4()), "expected_version": 2, "type": "wait", "params": {"minutes": 62}
        }).status_code, 200)
        self.assertEqual(self.fly("EFHK", 3).status_code, 200)
        history = self.history()
        self.assertEqual([(v["airport_ident"], v["sequence_no"], v["arrived_at_game_time"], v["departed_at_game_time"])
                          for v in history["visits"]], [("EFHK", 1, 0, 0), ("EETN", 2, 58, 120), ("EFHK", 3, 178, None)])
        self.assertEqual(history["last_departures"], {"EFHK": 0, "EETN": 120})
        self.assertEqual(self.client.post("/api/v1/games/" + self.game_id + "/commands", json={
            "command_id": str(uuid.uuid4()), "expected_version": 4, "type": "wait", "params": {"minutes": 62}
        }).status_code, 200)
        self.assertEqual(self.fly("EETN", 5).status_code, 200)
        self.assertEqual(self.history()["last_departures"]["EFHK"], 240)

    def test_history_survives_new_app_and_finished_session(self):
        self.assertEqual(self.fly("EETN", 1).status_code, 200)
        before = self.history()
        fresh_client = create_app().test_client()
        response = fresh_client.get(self.url, headers=self.auth_headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, before)
        connection = pymysql.connect(**self.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute("UPDATE game SET status='lost' WHERE id=%s", (self.game_id,))
            connection.commit()
        finally:
            connection.close()
        self.assertEqual(self.history(), before)

    def test_sessions_are_isolated(self):
        self.assertEqual(self.fly("EETN", 1).status_code, 200)
        before = self.history()
        created = self.client.post("/api/v1/games", json={}, headers={"Idempotency-Key": str(uuid.uuid4())})
        self.assertEqual(created.status_code, 201)
        other = self.client.get("/api/v1/games/" + created.json["id"] + "/visits")
        self.assertEqual(other.status_code, 200)
        self.assertEqual(len(other.json["visits"]), 1)
        self.assertIsNone(other.json["visits"][0]["departed_at_game_time"])
        self.assertEqual(other.json["last_departures"], {})
        self.assertEqual(self.history(), before)

    def test_authorization_and_missing_sessions(self):
        stranger = self.app.test_client()
        self.assertEqual(stranger.get(self.url).status_code, 401)
        created = stranger.post("/api/v1/games", json={}, headers={"Idempotency-Key": str(uuid.uuid4())})
        self.assertEqual(created.status_code, 201)
        response = stranger.get(self.url, headers={"Authorization": "Bearer " + created.json["plain_key"]})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.client.get("/api/v1/games/" + str(uuid.uuid4()) + "/visits").status_code, 404)
        self.assertEqual(self.client.get("/api/v1/games/invalid/visits").status_code, 404)

    def test_rejected_and_failed_flights_leave_history_unchanged(self):
        before = self.history()
        self.assertEqual(self.fly("EFHK", 1).status_code, 422)
        self.assertEqual(self.history(), before)
        with patch("services.actions.record_action", side_effect=pymysql.OperationalError("Storage failed")):
            with self.assertLogs("app", level="ERROR"):
                self.assertEqual(self.fly("EETN", 1).status_code, 503)
        self.assertEqual(self.history(), before)

    def test_database_error(self):
        with patch("routes.games.get_db", side_effect=pymysql.OperationalError("Offline")):
            with self.assertLogs("app", level="ERROR"):
                response = self.client.get(self.url)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json["code"], "STORAGE_UNAVAILABLE")
