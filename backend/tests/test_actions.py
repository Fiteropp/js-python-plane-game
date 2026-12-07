import os
import threading
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import pymysql
from pymysql.constants import CLIENT

from app import create_app
from config import Config
from routes.games import _session_state
from services.actions import ActionError, save_action


@unittest.skipUnless(os.environ.get("TEST_DB_PORT"), "Set TEST_DB_PORT to a test MariaDB server.")
class GameTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.settings = {
            "host": os.environ.get("TEST_DB_HOST", "127.0.0.1"),
            "port": int(os.environ["TEST_DB_PORT"]),
            "user": os.environ.get("TEST_DB_USER", "root"),
            "password": os.environ.get("TEST_DB_PASSWORD", ""),
            "cursorclass": pymysql.cursors.DictCursor,
            "client_flag": CLIENT.MULTI_STATEMENTS,
        }
        cls.database = "test_actions_" + uuid.uuid4().hex
        connection = pymysql.connect(**cls.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute("CREATE DATABASE " + cls.database)
                cursor.execute("USE " + cls.database)
                cursor.execute("""
                    CREATE TABLE airport (
                        ident VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci PRIMARY KEY,
                        name VARCHAR(100), latitude_deg DOUBLE, longitude_deg DOUBLE
                    ) ENGINE=InnoDB
                """)
                schema = Path(__file__).resolve().parents[1] / "db" / "02_schema_rebuild.sql"
                cursor.execute(schema.read_text(encoding="utf-8-sig"))
                while cursor.nextset():
                    pass
                cursor.execute("INSERT INTO airport VALUES ('EFHK', 'Helsinki', 60.3172, 24.9633), ('EETN', 'Tallinn', 59.4133, 24.8328)")
            connection.commit()
        finally:
            connection.close()
        cls.settings["database"] = cls.database
        cls.config_patch = patch.multiple(
            Config, DB_HOST=cls.settings["host"], DB_PORT=cls.settings["port"],
            DB_USER=cls.settings["user"], DB_PASSWORD=cls.settings["password"], DB_NAME=cls.database,
        )
        cls.config_patch.start()
        cls.app = create_app()
        cls.app.testing = True

    @classmethod
    def tearDownClass(cls):
        cls.config_patch.stop()
        connection = pymysql.connect(**cls.settings)
        try:
            if not cls.database.startswith("test_actions_"):
                raise RuntimeError("Unexpected test database")
            with connection.cursor() as cursor:
                cursor.execute("DROP DATABASE " + cls.database)
        finally:
            connection.close()

    def setUp(self):
        self.client = self.app.test_client()
        self.game_id = str(uuid.uuid4())
        response = self.client.post("/api/v1/games", json={"username": "Test pilot"}, headers={"Idempotency-Key": self.game_id})
        self.assertEqual(response.status_code, 201)
        self.initial = response.json
        self.auth_headers = {"Authorization": "Bearer " + self.initial["plain_key"]}
        self.client.environ_base["HTTP_AUTHORIZATION"] = self.auth_headers["Authorization"]
        # The creation response carries one-off fields (username/plain_key) that
        # GET /games/<id> does not return.
        self.initial_state = {key: value for key, value in self.initial.items() if key not in {"username", "plain_key"}}

    def state(self):
        return self.client.get("/api/v1/games/" + self.game_id).json


class ActionTests(GameTestCase):
    def run_action(self, command_id, action, params=None, version=1, kind="fly"):
        connection = pymysql.connect(**self.settings)
        try:
            return save_action(connection, self.game_id, command_id, kind, params or {}, version, action, _session_state)
        finally:
            connection.close()

    def flight(self, cursor, game, params):
        cursor.execute("UPDATE plane SET fuel = fuel - 15, condition_pct = condition_pct - 2 WHERE game_id = %s", (game["id"],))
        cursor.execute("UPDATE game SET location = 'EETN', game_time = game_time + 50 WHERE id = %s", (game["id"],))
        return {"destination": "EETN"}

    def test_creation_retry_returns_original_response(self):
        self.run_action("flight_one", self.flight)
        response = self.client.post("/api/v1/games", json={"username": "Test pilot"}, headers={"Idempotency-Key": self.game_id})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json, self.initial)
        response = self.client.post("/api/v1/games", json={"username": "Different name"}, headers={"Idempotency-Key": self.game_id})
        self.assertEqual(response.status_code, 409)

    def test_flight_saved_and_replayed_after_other_action(self):
        first = self.run_action("flight_one", self.flight)
        self.assertEqual(first["state"]["plane"]["fuel"], self.initial["plane"]["fuel"] - 15)
        self.assertEqual(first["state"]["location_ident"], "EETN")
        self.assertEqual(first["state"]["game_time"], 50)
        self.assertEqual(first["state"]["state_version"], 2)
        self.run_action("flight_two", self.flight, version=2)
        replay = self.run_action("flight_one", lambda *args: self.fail("Repeated action executed"))
        self.assertEqual(first, replay)
        self.assertEqual(self.state()["plane"]["fuel"], self.initial["plane"]["fuel"] - 30)

    def test_stale_and_reused_identifiers(self):
        self.run_action("same_id", self.flight, {"destination": "EETN"})
        for command_id, params, code in [
            ("same_id", {"destination": "EFHK"}, "COMMAND_ID_REUSED"),
            ("new_id", {}, "STALE_STATE"),
        ]:
            with self.assertRaises(ActionError) as error:
                self.run_action(command_id, self.flight, params)
            self.assertEqual(error.exception.code, code)
        self.assertEqual(self.state()["state_version"], 2)

    def test_failure_after_resource_update_rolls_back(self):
        def fail(cursor, game, params):
            self.flight(cursor, game, params)
            raise RuntimeError("Settlement failed")
        with self.assertRaises(RuntimeError):
            self.run_action("retryable", fail)
        self.assertEqual(self.state(), self.initial_state)
        self.run_action("retryable", self.flight)
        self.assertEqual(self.state()["state_version"], 2)

    def test_log_write_failure_rolls_back_resources(self):
        connection = pymysql.connect(**self.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute("CREATE TRIGGER reject_action BEFORE INSERT ON action_log FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'storage failure'")
            with self.assertRaises(pymysql.MySQLError):
                self.run_action("failed_log", self.flight)
            self.assertEqual(self.state(), self.initial_state)
        finally:
            with connection.cursor() as cursor:
                cursor.execute("DROP TRIGGER IF EXISTS reject_action")
            connection.close()

    def test_concurrent_retries_apply_once(self):
        ready = threading.Barrier(6)
        def send(index):
            ready.wait(timeout=10)
            return self.run_action("concurrent", self.flight)
        with ThreadPoolExecutor(max_workers=6) as pool:
            responses = list(pool.map(send, range(6)))
        self.assertTrue(all(result == responses[0] for result in responses))
        self.assertEqual(self.state()["plane"]["fuel"], self.initial["plane"]["fuel"] - 15)
        self.assertEqual(self.state()["state_version"], 2)

    def test_different_concurrent_actions_require_fresh_state(self):
        ready = threading.Barrier(2)
        def send(command_id):
            ready.wait(timeout=10)
            try:
                self.run_action(command_id, self.flight)
                return "saved"
            except ActionError as error:
                return error.code
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(send, ["one", "two"]))
        self.assertCountEqual(results, ["saved", "STALE_STATE"])
        self.assertEqual(self.state()["plane"]["fuel"], self.initial["plane"]["fuel"] - 15)

    def test_trade_and_reward_penalty_are_not_repeated(self):
        def settle(cursor, game, params):
            cursor.execute("UPDATE game SET money = money + 50 + 200 - 50, reputation = reputation + 10 - 2 WHERE id = %s", (game["id"],))
            cursor.execute("UPDATE plane SET fuel = fuel - 20 WHERE game_id = %s", (game["id"],))
            cursor.execute("INSERT INTO fuel_trade (game_id, airport_ident, direction, quantity, unit_price, total_price, game_time) VALUES (%s, 'EFHK', 'sell', 20, 2.5, 50, 0)", (game["id"],))
            return {"reward": 200, "penalty": 50}
        first = self.run_action("settlement", settle, kind="settle_delivery")
        second = self.run_action("settlement", settle, kind="settle_delivery")
        self.assertEqual(first, second)
        self.assertEqual(self.state()["money"], self.initial["money"] + 200)
        self.assertEqual(self.state()["reputation"], 8)
        connection = pymysql.connect(**self.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT COUNT(*) AS count FROM fuel_trade WHERE game_id = %s", (self.game_id,))
                self.assertEqual(cursor.fetchone()["count"], 1)
        finally:
            connection.close()

    def test_json_response_failure_rolls_back(self):
        def invalid_response(cursor, game, params):
            self.flight(cursor, game, params)
            return {"invalid": float("nan")}
        with self.assertRaises(ValueError):
            self.run_action("json_failure", invalid_response)
        self.assertEqual(self.state(), self.initial_state)

    def test_finished_game_replays_prior_action(self):
        def finish(cursor, game, params):
            cursor.execute("UPDATE game SET status = 'won' WHERE id = %s", (game["id"],))
            return {"won": True}
        first = self.run_action("finish", finish)
        self.assertEqual(self.run_action("finish", finish), first)
        with self.assertRaises(ActionError) as error:
            self.run_action("after_finish", self.flight, version=2)
        self.assertEqual(error.exception.code, "GAME_FINISHED")

    def test_invalid_request_never_runs_handler(self):
        for params in [{"fuel": float("inf")}, [1, 2]]:
            with self.assertRaises(ActionError):
                self.run_action("invalid", lambda *args: self.fail("Handler ran"), params)
        self.assertEqual(self.state(), self.initial_state)

    def test_create_failure_rolls_back_account_and_game(self):
        game_id = str(uuid.uuid4())
        with patch("routes.games.record_action", side_effect=pymysql.OperationalError("Write failed")):
            with self.assertLogs(self.app.logger, level="ERROR"):
                response = self.client.post("/api/v1/games", json={}, headers={"Idempotency-Key": game_id})
        self.assertEqual(response.status_code, 503)
        connection = pymysql.connect(**self.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT COUNT(*) AS count FROM game WHERE id = %s", (game_id,))
                self.assertEqual(cursor.fetchone()["count"], 0)
                cursor.execute("SELECT COUNT(*) AS count FROM player_account WHERE username = %s", ("local-" + game_id.replace("-", ""),))
                self.assertEqual(cursor.fetchone()["count"], 0)
        finally:
            connection.close()

    def test_commit_failure_rolls_back(self):
        connection = pymysql.connect(**self.settings)
        try:
            with patch.object(connection, "commit", side_effect=pymysql.OperationalError("Commit failed")):
                with self.assertRaises(pymysql.OperationalError):
                    save_action(connection, self.game_id, "failed_commit", "fly", {}, 1, self.flight, _session_state)
            self.assertEqual(self.state(), self.initial_state)
            self.run_action("failed_commit", self.flight)
            self.assertEqual(self.state()["state_version"], 2)
        finally:
            connection.close()

    def test_lost_commit_response_can_be_retried(self):
        connection = pymysql.connect(**self.settings)
        commit = connection.commit
        def lose_response():
            commit()
            connection.close()
            raise pymysql.OperationalError("Connection lost after commit")
        with patch.object(connection, "commit", side_effect=lose_response):
            with self.assertRaises(pymysql.OperationalError):
                save_action(connection, self.game_id, "lost_response", "fly", {}, 1, self.flight, _session_state)
        result = self.run_action("lost_response", lambda *args: self.fail("Repeated committed action"))
        self.assertEqual(result["state"]["plane"]["fuel"], self.initial["plane"]["fuel"] - 15)
        self.assertEqual(self.state()["state_version"], 2)

    def test_existing_transaction_is_not_committed(self):
        connection = pymysql.connect(**self.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute("UPDATE game SET money = 1 WHERE id = %s", (self.game_id,))
            with self.assertRaises(RuntimeError):
                save_action(connection, self.game_id, "nested", "fly", {}, 1, self.flight, _session_state)
            connection.rollback()
            self.assertEqual(self.state(), self.initial_state)
        finally:
            connection.close()

    def test_database_constraint_rejects_partial_action(self):
        def invalid(cursor, game, params):
            self.flight(cursor, game, params)
            cursor.execute("UPDATE plane SET fuel = -1 WHERE game_id = %s", (game["id"],))
        with self.assertRaises(pymysql.MySQLError):
            self.run_action("invalid_fuel", invalid)
        self.assertEqual(self.state(), self.initial_state)

    def test_concurrent_creation_retries_create_one_account(self):
        game_id = str(uuid.uuid4())
        ready = threading.Barrier(4)
        def send(index):
            with self.app.test_client() as client:
                ready.wait(timeout=10)
                response = client.post("/api/v1/games", json={}, headers={"Idempotency-Key": game_id})
                if response.status_code == 503:
                    response = client.post("/api/v1/games", json={}, headers={"Idempotency-Key": game_id})
                self.assertEqual(response.status_code, 201)
                return response.json
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(send, range(4)))
        self.assertTrue(all(result == results[0] for result in results))
        connection = pymysql.connect(**self.settings)
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT COUNT(*) AS count FROM player_account WHERE username = %s", ("local-" + game_id.replace("-", ""),))
                self.assertEqual(cursor.fetchone()["count"], 1)
                cursor.execute("SELECT COUNT(*) AS count FROM action_log WHERE game_id = %s", (game_id,))
                self.assertEqual(cursor.fetchone()["count"], 1)
        finally:
            connection.close()


if __name__ == "__main__":
    unittest.main()
