import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

import pymysql
from tests.test_actions import GameTestCase


class FuelTradingTests(GameTestCase):
    def setUp(self):
        super().setUp()
        self.sql("UPDATE plane SET fuel=50 WHERE game_id=%s", (self.game_id,))
        self.sql("UPDATE game SET money=1000 WHERE id=%s", (self.game_id,))
        self.sql("UPDATE playable_airport SET fuel_buy_price=2.5, fuel_sell_price=1.5, is_active=1 WHERE airport_ident='EFHK'")
        self.url = "/api/v1/games/" + self.game_id + "/commands"
        self.command = {"command_id": str(uuid.uuid4()), "expected_version": 1,
                        "type": "trade_fuel", "params": {"direction": "buy", "litres": 10}}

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

    def snapshot(self):
        return [self.sql("SELECT * FROM game WHERE id=%s", (self.game_id,))] + [
            self.sql("SELECT * FROM " + table + " WHERE game_id=%s ORDER BY id", (self.game_id,))
            for table in ("plane", "fuel_trade", "action_log")
        ]

    def send(self):
        return self.client.post(self.url, json=self.command)

    def reject(self, code, status):
        before = self.snapshot()
        response = self.send()
        self.assertEqual(response.status_code, status, response.json)
        self.assertEqual(response.json["code"], code)
        self.assertEqual(self.snapshot(), before)

    def test_buy_sell_and_receipt(self):
        response = self.send()
        self.assertEqual(response.status_code, 200, response.json)
        state = response.json["state"]
        self.assertEqual((state["money"], state["plane"]["fuel"], state["game_time"]), (975, 60, 0))
        self.assertEqual(response.json["result"]["unit_price"], 2.5)
        self.command.update(command_id=str(uuid.uuid4()), expected_version=2, params={"direction": "sell", "quantity": "10"})
        response = self.send()
        self.assertEqual(response.status_code, 200, response.json)
        self.assertEqual(response.json["state"]["money"], 990)
        self.assertEqual(response.json["state"]["plane"]["fuel"], 50)
        trades = self.sql("SELECT * FROM fuel_trade WHERE game_id=%s ORDER BY id", (self.game_id,))
        self.assertEqual([row["direction"] for row in trades], ["buy", "sell"])
        self.assertEqual([float(row["total_price"]) for row in trades], [25, 15])
        self.assertEqual(self.state()["reputation"], self.initial["reputation"])

    def test_invalid_quantities_and_fields(self):
        for value in (0, -1, 0.01, "1.001", "NaN", "Infinity", "-Infinity", "abc", None, True, [], {}):
            with self.subTest(value=value):
                self.command["params"] = {"direction": "buy", "litres": value}
                self.reject("INVALID_INPUT", 422)
        for params in ({}, {"litres": 1, "quantity": 2}, {"litres": 1, "unit_price": 0}, {"litres": 1, "direction": "other"}):
            self.command["params"] = params
            self.reject("INVALID_INPUT", 422)

    def test_limits_and_exact_balance(self):
        self.command["params"]["litres"] = 131
        self.reject("TANK_CAPACITY", 409)
        self.command["params"] = {"direction": "sell", "litres": 51}
        self.reject("INSUFFICIENT_FUEL", 409)
        self.sql("UPDATE game SET money=24.99 WHERE id=%s", (self.game_id,))
        self.command["params"] = {"litres": 10}
        self.reject("INSUFFICIENT_FUNDS", 409)
        self.sql("UPDATE game SET money=25 WHERE id=%s", (self.game_id,))
        self.assertEqual(self.send().json["state"]["money"], 0)

    def test_full_keeps_fractional_remainder(self):
        self.sql("UPDATE plane SET fuel=50.25 WHERE game_id=%s", (self.game_id,))
        self.command.update(type="refuel", params={"litres": "full"})
        response = self.send()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["result"]["quantity"], 129)
        self.assertEqual(response.json["state"]["plane"]["fuel"], 179.25)
        self.command.update(command_id=str(uuid.uuid4()), expected_version=2)
        self.reject("INVALID_INPUT", 422)
        self.command.update(type="trade_fuel", params={"direction": "sell", "litres": "full"})
        response = self.send()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["state"]["plane"]["fuel"], 0.25)

    def test_prices_from_current_airport_and_round_half_up(self):
        self.sql("UPDATE playable_airport SET fuel_buy_price=2.125 WHERE airport_ident='EFHK'")
        self.command["params"]["litres"] = 1
        response = self.send()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["result"]["total_price"], 2.13)
        self.assertEqual(response.json["state"]["money"], 997.87)

    def test_unavailable_market_and_finished_game(self):
        self.sql("UPDATE playable_airport SET is_active=0 WHERE airport_ident='EFHK'")
        self.reject("ROUTE_UNAVAILABLE", 409)
        self.sql("UPDATE playable_airport SET is_active=1 WHERE airport_ident='EFHK'")
        self.sql("UPDATE game SET status='lost' WHERE id=%s", (self.game_id,))
        self.reject("GAME_FINISHED", 409)

    def test_retry_and_conflicting_identifier(self):
        first = self.send()
        self.assertEqual(first.status_code, 200)
        before = self.snapshot()
        self.assertEqual(self.send().json, first.json)
        self.assertEqual(self.snapshot(), before)
        self.command["params"]["litres"] = 11
        self.reject("COMMAND_ID_REUSED", 409)
        self.command["command_id"] = str(uuid.uuid4())
        self.reject("STALE_STATE", 409)

    def test_concurrent_retry_applies_once(self):
        ready = threading.Barrier(4)
        def send(index):
            with self.app.test_client() as client:
                ready.wait(timeout=10)
                response = client.post(self.url, json=self.command, headers=self.auth_headers)
                return response.status_code, response.json
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(send, range(4)))
        self.assertTrue(all(result == results[0] for result in results))
        self.assertEqual(results[0][0], 200)
        self.assertEqual(self.state()["money"], 975)
        self.assertEqual(len(self.sql("SELECT id FROM fuel_trade WHERE game_id=%s", (self.game_id,))), 1)

    def test_storage_failure_rolls_back_trade(self):
        before = self.snapshot()
        with patch("services.actions.record_action", side_effect=pymysql.OperationalError("Write failed")):
            with self.assertLogs("app", level="ERROR"):
                response = self.send()
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.send().status_code, 200)
