import uuid
from unittest.mock import patch

import pymysql

from tests.test_actions import GameTestCase


class HistoryTests(GameTestCase):
    def setUp(self):
        super().setUp()
        connection = pymysql.connect(**self.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute("""
                    INSERT INTO playable_airport
                        (airport_ident, fuel_buy_price, fuel_sell_price, today_date, week_start_date)
                    VALUES ('EETN', 2, 1, CURRENT_DATE(), CURRENT_DATE())
                    ON DUPLICATE KEY UPDATE is_active = 1
                """)
            connection.commit()
        finally:
            connection.close()

    def history(self, after=0):
        response = self.client.get(
            "/api/v1/games/" + self.game_id + "/history?after_version=" + str(after)
        )
        self.assertEqual(response.status_code, 200, response.json)
        return response.json

    def command(self, kind, params, version, command_id=None):
        return self.client.post("/api/v1/games/" + self.game_id + "/commands", json={
            "command_id": command_id or str(uuid.uuid4()),
            "expected_version": version,
            "type": kind,
            "params": params,
        })

    def test_creation_is_a_history_receipt_without_secrets(self):
        payload = self.history()
        self.assertIsNone(payload["next_after_version"])
        self.assertEqual(len(payload["receipts"]), 1)
        receipt = payload["receipts"][0]
        self.assertEqual(receipt["type"], "create_game")
        self.assertEqual(receipt["state_version"], 1)
        self.assertEqual(receipt["game_time"], 0)
        self.assertEqual(receipt["changes"], {"location": "EFHK"})
        self.assertNotIn("plain_key", receipt)

    def test_flight_and_wait_receipts(self):
        flown = self.command("fly", {"destination_ident": "EETN"}, 1)
        self.assertEqual(flown.status_code, 200, flown.json)
        waited = self.command("wait", {"minutes": 5}, 2)
        self.assertEqual(waited.status_code, 200, waited.json)

        receipts = self.history(1)["receipts"]
        self.assertEqual([receipt["type"] for receipt in receipts], ["fly", "wait"])
        flight = receipts[0]
        self.assertEqual(flight["state_version"], 2)
        self.assertEqual(flight["changes"]["location"], "EETN")
        self.assertLess(flight["changes"]["fuel"], 0)
        self.assertIn({"type": "arrived", "airport": "EETN"}, flight["events"])
        self.assertEqual(receipts[1]["changes"]["game_time"], 5)
        self.assertEqual(receipts[1]["events"], [{"type": "waited", "minutes": 5}])
        self.assertEqual(self.history(3)["receipts"], [])

    def test_pagination_uses_next_version(self):
        for minutes in (1, 2, 3):
            self.assertEqual(self.command("wait", {"minutes": minutes}, minutes).status_code, 200)
        with patch("routes.games.HISTORY_PAGE_SIZE", 2):
            first = self.history()
            self.assertEqual([receipt["state_version"] for receipt in first["receipts"]], [1, 2])
            self.assertEqual(first["next_after_version"], 2)
            second = self.history(first["next_after_version"])
            self.assertEqual([receipt["state_version"] for receipt in second["receipts"]], [3, 4])
            self.assertIsNone(second["next_after_version"])

    def test_input_and_authorization_errors(self):
        for value in ("-1", "abc", "1.5"):
            response = self.client.get(
                "/api/v1/games/" + self.game_id + "/history?after_version=" + value
            )
            self.assertEqual(response.status_code, 400)
        stranger = self.app.test_client()
        self.assertEqual(
            stranger.get("/api/v1/games/" + self.game_id + "/history").status_code, 401
        )
        self.assertEqual(
            self.client.get("/api/v1/games/" + str(uuid.uuid4()) + "/history").status_code, 404
        )
