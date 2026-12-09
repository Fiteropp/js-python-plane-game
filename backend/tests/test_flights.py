import threading
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from unittest.mock import patch

import pymysql

from tests.test_actions import GameTestCase
from services.flights import flight_estimate


class FlightEstimateTests(unittest.TestCase):
    def test_balance_examples(self):
        plane = {"fuel": 200, "fuel_capacity": 200, "fuel_burn_per_km": 0.1, "speed_kmh": 300}
        for distance, condition, fuel, wear, minutes in [
            (100, 100, 15, 1.5, 50),
            (300, 50, 35, 2.5, 90),
            (800, 100, 85, 5, 190),
            (300, 49.99, 42.5, 2.5, 105),
            (300.01, 100, 35.01, 2.51, 91),
        ]:
            with self.subTest(distance=distance, condition=condition):
                plane["condition_pct"] = condition
                with patch("flight_fuel_calc.flight_distance.Calculate_dist.dist", return_value=distance):
                    estimate = flight_estimate({}, {}, plane)
                self.assertEqual(estimate["fuel_required"], fuel)
                self.assertEqual(estimate["condition_loss"], wear)
                self.assertEqual(estimate["flight_minutes"], minutes)

    def test_fatal_wear_threshold(self):
        plane = {"fuel": 200, "fuel_capacity": 200, "fuel_burn_per_km": 0.1, "speed_kmh": 300}
        for condition, destroyed in [(1.5, True), (1.51, True), (1.52, False)]:
            with self.subTest(condition=condition):
                plane["condition_pct"] = condition
                with patch("flight_fuel_calc.flight_distance.Calculate_dist.dist", return_value=100.77):
                    estimate = flight_estimate({}, {}, plane)
                self.assertEqual(estimate["would_destroy"], destroyed)

    def test_exact_flight_minutes(self):
        plane = {"fuel": 200, "fuel_capacity": 200, "fuel_burn_per_km": 0.1, "condition_pct": 49}
        for speed, distance, minutes in [(220, 202.4, 99), (221.1, 206.36, 100), (220, 202.41, 100)]:
            with self.subTest(speed=speed, distance=distance):
                plane["speed_kmh"] = speed
                with patch("flight_fuel_calc.flight_distance.Calculate_dist.dist", return_value=distance):
                    estimate = flight_estimate({}, {}, plane)
                self.assertEqual(estimate["flight_minutes"], minutes)


class FlightTests(GameTestCase):
    def setUp(self):
        super().setUp()
        self.url = "/api/v1/games/" + self.game_id + "/commands"
        self.command = {
            "command_id": str(uuid.uuid4()), "type": "fly", "expected_version": 1,
            "params": {"destination_ident": "EETN"},
        }
        self.sql("""
            INSERT INTO playable_airport (airport_ident, fuel_buy_price, fuel_sell_price, today_date, week_start_date, is_active)
            VALUES ('EETN', 2, 1, CURRENT_DATE(), CURRENT_DATE(), 1)
            ON DUPLICATE KEY UPDATE is_active = 1
        """)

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
        return [self.sql("SELECT * FROM game WHERE id = %s", (self.game_id,))] + [
            self.sql("SELECT * FROM " + table + " WHERE game_id = %s ORDER BY id", (self.game_id,))
            for table in ("plane", "airport_visit", "action_log", "delivery")
        ]

    def preview(self):
        response = self.client.get("/api/v1/games/" + self.game_id + "/routes")
        self.assertEqual(response.status_code, 200)
        return next(route for route in response.json["routes"] if route["destination_ident"] == "EETN")

    def rejected(self, code, status=409):
        before = self.snapshot()
        response = self.client.post(self.url, json=self.command)
        self.assertEqual(response.status_code, status, response.json)
        self.assertEqual(response.json["code"], code)
        self.assertEqual(self.snapshot(), before)

    def test_flight_matches_preview_and_records_both_airports(self):
        preview = self.preview()
        self.assertEqual(preview["fuel_required"], 20.12)
        self.assertEqual(preview["condition_loss"], 1.51)
        self.assertEqual(preview["flight_minutes"], 58)
        response = self.client.post(self.url, json=self.command)
        self.assertEqual(response.status_code, 200, response.json)
        state = response.json["state"]
        self.assertEqual(state, self.state())
        self.assertEqual(state["location_ident"], "EETN")
        self.assertEqual(state["plane"]["fuel"], 159.88)
        self.assertEqual(state["plane"]["condition_pct"], 98.49)
        self.assertEqual(state["game_time"], 58)
        self.assertEqual(state["state_version"], 2)
        self.assertEqual(state["money"], self.initial["money"])
        self.assertEqual(state["reputation"], self.initial["reputation"])
        for field in ("distance_km", "fuel_required", "condition_loss", "flight_minutes"):
            self.assertEqual(response.json["result"][field], preview[field])
        visits = self.sql("SELECT * FROM airport_visit WHERE game_id = %s ORDER BY sequence_no", (self.game_id,))
        self.assertEqual([(v["airport_ident"], v["sequence_no"], v["arrived_at_game_time"], v["departed_at_game_time"])
                          for v in visits], [("EFHK", 1, 0, 0), ("EETN", 2, 58, None)])
        plane = self.sql("SELECT * FROM plane WHERE game_id = %s", (self.game_id,))[0]
        self.assertEqual(plane["total_flight_time"], 58)
        self.assertEqual(plane["total_distance_km"], Decimal("100.77"))
        self.sql("UPDATE game SET game_time = 120 WHERE id = %s", (self.game_id,))
        self.command.update(command_id=str(uuid.uuid4()), expected_version=2, params={"destination_ident": "EFHK"})
        self.assertEqual(self.client.post(self.url, json=self.command).status_code, 200)
        visits = self.sql("SELECT * FROM airport_visit WHERE game_id = %s ORDER BY sequence_no", (self.game_id,))
        self.assertEqual(len(visits), 3)
        self.assertEqual(visits[1]["departed_at_game_time"], 120)
        self.assertEqual(visits[2]["arrived_at_game_time"], 178)

    def test_exact_fuel_and_condition_threshold(self):
        self.sql("UPDATE plane SET condition_pct = 50, fuel = 20.12 WHERE game_id = %s", (self.game_id,))
        response = self.client.post(self.url, json=self.command)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["state"]["plane"]["fuel"], 0)
        self.assertEqual(response.json["state"]["plane"]["condition_pct"], 48.49)
        self.assertEqual(response.json["state"]["game_time"], 58)

    def test_damaged_plane_uses_departure_condition(self):
        self.sql("UPDATE plane SET condition_pct = 49.99 WHERE game_id = %s", (self.game_id,))
        preview = self.preview()
        self.assertEqual(preview["fuel_required"], 23.9)
        self.assertEqual(preview["flight_minutes"], 65)
        response = self.client.post(self.url, json=self.command)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["state"]["plane"]["fuel"], 156.1)
        self.assertEqual(response.json["state"]["game_time"], 65)

    def test_invalid_destinations_do_not_change_state(self):
        for destination in ("EFHK", "UNKNOWN"):
            self.command["params"]["destination_ident"] = destination
            self.rejected("ROUTE_UNAVAILABLE" if destination == "EFHK" else "AIRPORT_UNAVAILABLE", 422)
        self.command["params"]["destination_ident"] = "EETN"
        self.sql("UPDATE playable_airport SET is_active = 0 WHERE airport_ident = 'EETN'")
        self.rejected("AIRPORT_UNAVAILABLE", 422)

    def test_range_boundaries(self):
        with patch("flight_fuel_calc.flight_distance.Calculate_dist.dist", return_value=800.01):
            self.rejected("ROUTE_UNAVAILABLE", 422)
        for distance in (0.01, 800):
            with self.subTest(distance=distance), patch("flight_fuel_calc.flight_distance.Calculate_dist.dist", return_value=distance):
                response = self.client.post(self.url, json=self.command)
                self.assertEqual(response.status_code, 200, response.json)
                self.command.update(command_id=str(uuid.uuid4()), expected_version=2, params={"destination_ident": "EFHK"})
                self.sql("UPDATE game SET game_time = 120 WHERE id = %s", (self.game_id,))

    def test_unavailable_aircraft_and_fuel(self):
        for fuel, condition, status, code in [
            (20.11, 100, "active", "INSUFFICIENT_FUEL"),
            (180, 0, "active", "AIRCRAFT_DESTROYED"),
            (180, 100, "destroyed", "AIRCRAFT_DESTROYED"),
            (180, 100, "maintenance", "AIRCRAFT_UNAVAILABLE"),
        ]:
            with self.subTest(code=code):
                self.sql("UPDATE plane SET fuel = %s, condition_pct = %s, status = %s WHERE game_id = %s",
                         (fuel, condition, status, self.game_id))
                self.assertIn(code, self.preview()["blocked_by"])
                self.rejected(code)

    def test_finished_session_rejects_flight(self):
        for status in ("won", "lost"):
            self.sql("UPDATE game SET status = %s WHERE id = %s", (status, self.game_id))
            self.rejected("GAME_FINISHED")

    def test_airport_lock_checks_departure_time(self):
        self.sql("""
            INSERT INTO airport_access (game_id, airport_ident, is_locked, locked_until_game_time)
            VALUES (%s, 'EETN', 1, 28)
        """, (self.game_id,))
        self.rejected("AIRPORT_LOCKED")
        self.sql("UPDATE game SET game_time = 28 WHERE id = %s", (self.game_id,))
        self.assertEqual(self.client.post(self.url, json=self.command).status_code, 200)
        self.assertEqual(self.state()["game_time"], 86)

    def test_permanent_and_visit_locks(self):
        self.sql("INSERT INTO airport_access (game_id, airport_ident, is_locked) VALUES (%s, 'EETN', 1)", (self.game_id,))
        self.rejected("AIRPORT_LOCKED")
        self.sql("UPDATE airport_access SET unlock_at_visit_seq = 2 WHERE game_id = %s", (self.game_id,))
        self.rejected("AIRPORT_LOCKED")
        self.sql("INSERT INTO airport_visit (game_id, airport_ident, sequence_no, arrived_at_game_time) VALUES (%s, 'EFHK', 2, 0)", (self.game_id,))
        self.assertEqual(self.client.post(self.url, json=self.command).status_code, 200)

    def test_fatal_wear_ends_game_without_delivery_payment(self):
        self.sql("UPDATE plane SET condition_pct = 1.5 WHERE game_id = %s", (self.game_id,))
        self.sql("""
            INSERT INTO delivery (game_id, plane_id, origin_ident, destination_ident, status,
                                  reward_money, reward_reputation, time_limit, offered_at_game_time)
            SELECT game_id, id, 'EFHK', 'EETN', 'active', 500, 10, 100, 0 FROM plane WHERE game_id = %s
            UNION ALL
            SELECT game_id, id, 'EFHK', 'EETN', 'active', 200, 10, 100, 0 FROM plane WHERE game_id = %s
        """, (self.game_id, self.game_id))
        self.sql("UPDATE delivery SET deadline_game_time = 1 WHERE game_id = %s", (self.game_id,))
        self.assertTrue(self.preview()["would_destroy"])
        response = self.client.post(self.url, json=self.command)
        self.assertEqual(response.status_code, 200)
        state = response.json["state"]
        self.assertEqual(state["plane"]["condition_pct"], 0)
        self.assertEqual(state["status"], "lost")
        self.assertEqual(state["money"], self.initial["money"])
        self.assertEqual(state["reputation"], self.initial["reputation"])
        self.assertIsNone(state["active_delivery"])
        self.assertEqual(state["active_deliveries"], [])
        self.assertEqual(self.sql("SELECT end_reason FROM game WHERE id = %s", (self.game_id,))[0]["end_reason"], "aircraft_destroyed")
        self.assertEqual(self.sql("SELECT status FROM plane WHERE game_id = %s", (self.game_id,))[0]["status"], "destroyed")
        self.assertEqual(self.sql("SELECT status, penalty_applied FROM delivery WHERE game_id = %s", (self.game_id,)),
                         [{"status": "failed", "penalty_applied": 0}] * 2)
        events = response.json["result"]["delivery_events"]
        self.assertEqual([(event["type"], event["paid_money"], event["reputation_delta"]) for event in events],
                         [("delivery_failed", 0, 0)] * 2)
        self.assertEqual(self.client.post(self.url, json=self.command).json, response.json)

    def test_invalid_command_bodies(self):
        before = self.snapshot()
        for body in (None, [], {},
                     {**self.command, "expected_version": True}, {**self.command, "command_id": ""},
                     {**self.command, "params": {"destination_ident": "EETN", "fuel": 0}},
                     {**self.command, "params": {"destination_ident": 12}}):
            with self.subTest(body=body):
                self.assertEqual(self.client.post(self.url, json=body).status_code, 400)
                self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.client.post(self.url, json={**self.command, "type": "unsupported"}).status_code, 422)
        self.assertEqual(self.client.post(self.url, data="{broken", content_type="application/json").status_code, 400)
        self.assertEqual(self.client.post("/api/v1/games/bad/commands", json=self.command).status_code, 404)
        self.assertEqual(self.client.post("/api/v1/games/" + str(uuid.uuid4()) + "/commands", json=self.command).status_code, 404)

    def test_stale_and_reused_commands(self):
        self.assertEqual(self.client.post(self.url, json=self.command).status_code, 200)
        self.command["params"]["destination_ident"] = "EFHK"
        self.rejected("COMMAND_ID_REUSED")
        self.command["command_id"] = str(uuid.uuid4())
        self.rejected("STALE_STATE")

    def test_concurrent_retries_apply_one_flight(self):
        ready = threading.Barrier(4)
        def send(index):
            with self.app.test_client() as client:
                ready.wait(timeout=10)
                response = client.post(self.url, json=self.command, headers=self.auth_headers)
                return response.status_code, response.json
        with ThreadPoolExecutor(max_workers=4) as pool:
            responses = list(pool.map(send, range(4)))
        self.assertTrue(all(result == responses[0] for result in responses))
        self.assertEqual(responses[0][0], 200)
        self.assertEqual(self.state()["plane"]["fuel"], 159.88)
        self.assertEqual(len(self.sql("SELECT id FROM airport_visit WHERE game_id = %s", (self.game_id,))), 2)

    def test_storage_failure_rolls_back_visits_and_resources(self):
        before = self.snapshot()
        with patch("services.actions.record_action", side_effect=pymysql.OperationalError("Storage failed")):
            with self.assertLogs("app", level="ERROR"):
                response = self.client.post(self.url, json=self.command)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.client.post(self.url, json=self.command).status_code, 200)

    def test_failed_return_keeps_current_visit_open(self):
        self.assertEqual(self.client.post(self.url, json=self.command).status_code, 200)
        self.sql("UPDATE game SET game_time = 120 WHERE id = %s", (self.game_id,))
        self.command.update(command_id=str(uuid.uuid4()), expected_version=2, params={"destination_ident": "EFHK"})
        before = self.snapshot()
        with patch("services.actions.record_action", side_effect=pymysql.OperationalError("Storage failed")):
            with self.assertLogs("app", level="ERROR"):
                response = self.client.post(self.url, json=self.command)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.snapshot(), before)
        response = self.client.post(self.url, json=self.command)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["state"]["game_time"], 178)
