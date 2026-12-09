from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
import uuid

import pymysql

from tests.test_actions import GameTestCase


class UpgradeTests(GameTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        with pymysql.connect(**cls.settings) as db:
            with db.cursor() as cursor:
                for filename in ("04_plane_upgrade.sql", "05_item.sql"):
                    cursor.execute((Path(__file__).resolve().parents[1] / "db" / filename).read_text(encoding="utf-8-sig"))
                    while cursor.nextset():
                        pass
                cursor.execute("""
                    INSERT INTO playable_airport (airport_ident, fuel_buy_price, fuel_sell_price, today_date, week_start_date)
                    VALUES ('EETN', 1, 1, CURRENT_DATE(), CURRENT_DATE())
                """)
            db.commit()

    def sql(self, stmt, params=()):
        with pymysql.connect(**self.settings) as db:
            with db.cursor() as cursor:
                cursor.execute(stmt, params)
                rows = cursor.fetchall()
            db.commit()
        return rows

    def setUp(self):
        super().setUp()
        self.root = f"/api/v1/games/{self.game_id}"

    def board(self):
        response = self.client.get(self.root + "/upgrades")
        self.assertEqual(response.status_code, 200, response.json)
        return response.json

    def fund(self):
        self.sql("UPDATE game SET money = 250000 WHERE id = %s", (self.game_id,))

    def send(self, kind, params, version, command_id=None, client=None):
        return (client or self.client).post(self.root + "/commands", headers=self.auth_headers, json={
            "type": kind, "params": params, "expected_version": version, "command_id": command_id or uuid.uuid4().hex,
        })

    def buy(self, upgrade, version):
        return self.send("buy_upgrade", {"plane_id": self.board()["plane_id"], "upgrade_code": upgrade}, version)

    def test_tank_levels_prices_rank_and_persistence(self):
        tank = "auxiliary_fuel_tanks"
        self.assertEqual(self.buy(tank, 1).json["code"], "INSUFFICIENT_FUNDS")
        self.assertEqual(self.buy("invalid_upgrade", 1).json["code"], "UPGRADE_UNAVAILABLE")
        self.fund()
        self.sql("UPDATE player_account p JOIN game g ON g.user_id = p.id SET p.is_local = 0 WHERE g.id = %s",
                 (self.game_id,))
        first = self.buy(tank, 1)
        self.assertEqual(first.status_code, 200, first.json)
        state = first.json["state"]
        self.assertEqual(state["money"], 215000)
        self.assertEqual(state["plane"]["fuel_capacity"], self.initial["plane"]["fuel_capacity"] + 50)
        self.assertEqual(state["plane"]["fuel"], self.initial["plane"]["fuel"])
        self.assertEqual(state["plane"]["condition_pct"], self.initial["plane"]["condition_pct"])
        self.assertEqual(self.state()["plane"]["upgrades"][0]["level"], 1)
        second = self.buy(tank, 2)
        self.assertEqual(second.status_code, 200, second.json)
        self.assertEqual(second.json["state"]["money"], 180000)
        self.assertEqual(self.buy(tank, 3).json["code"], "UPGRADE_MAX_LEVEL")
        self.assertEqual(self.state()["plane"]["fuel_capacity"], self.initial["plane"]["fuel_capacity"] + 100)
        rank = self.client.get("/api/leaderboard?sort=money").json["current_player"]
        self.assertEqual(rank["money"], 180000)
        receipt = self.client.get(self.root + "/history").json["receipts"][-1]
        self.assertEqual(receipt["events"][0]["type"], "upgrade_purchased")
        self.assertEqual(receipt["changes"]["money"], -35000)
        refuel = self.send("refuel", {"litres": "full"}, 3)
        self.assertEqual(refuel.json["state"]["plane"]["fuel"], self.initial["plane"]["fuel_capacity"] + 100)

    def test_ownership_concurrency_and_rollback(self):
        self.fund()
        plane_id = self.board()["plane_id"]
        params = {"plane_id": plane_id, "upgrade_code": "extended_cargo_pods"}
        stranger = self.app.test_client()
        self.assertEqual(stranger.get(self.root + "/upgrades").status_code, 401)
        self.assertEqual(stranger.post(self.root + "/commands", json={
            "type": "buy_upgrade", "params": params, "expected_version": 1, "command_id": "unauthorized",
        }).status_code, 401)
        self.assertEqual(self.send("buy_upgrade", {**params, "plane_id": str(int(plane_id) + 1)}, 1).status_code, 404)
        before = self.state()
        self.sql("""
            CREATE TRIGGER reject_upgrade BEFORE INSERT ON action_log
            FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'storage failure'
        """)
        try:
            self.assertEqual(self.send("buy_upgrade", params, 1).status_code, 503)
            self.assertEqual(self.state(), before)
        finally:
            self.sql("DROP TRIGGER reject_upgrade")

        barrier = Barrier(2, timeout=10)

        def purchase(_):
            with self.app.test_client() as client:
                barrier.wait()
                return self.send("buy_upgrade", params, 1, "repeated_purchase", client)

        with ThreadPoolExecutor(max_workers=2) as pool:
            first, replay = pool.map(purchase, range(2))
        self.assertEqual(first.status_code, 200, first.json)
        self.assertEqual(first.json, replay.json)
        self.assertEqual(self.state()["money"], before["money"] - 25000)
        self.assertEqual(self.state()["plane"]["cargo_capacity"], before["plane"]["cargo_capacity"] + 4)
        other = self.client.post("/api/v1/games", json={}).json
        self.assertEqual(other["plane"]["upgrades"], [])
        self.assertEqual(other["plane"]["cargo_capacity"], before["plane"]["cargo_capacity"])

    def test_cargo_upgrade_allows_acceptance_without_changing_the_manifest(self):
        self.fund()
        offers = self.client.get(self.root + "/deliveries").json["offers"]
        offer = offers[0]
        self.sql("UPDATE plane SET cargo_capacity = 0 WHERE game_id = %s", (self.game_id,))
        params = {"delivery_id": offer["id"]}
        self.assertEqual(self.send("accept_delivery", params, 1).json["code"], "DELIVERY_CARGO_CAPACITY")
        upgraded = self.buy("extended_cargo_pods", 1)
        self.assertEqual(upgraded.status_code, 200, upgraded.json)
        accepted = self.send("accept_delivery", params, 2)
        self.assertEqual(accepted.status_code, 200, accepted.json)
        state = accepted.json["state"]
        self.assertEqual(state["cargo"]["items"][0]["delivery_id"], offer["id"])
        self.assertEqual(state["active_deliveries"][0]["reward_money"], offer["reward_money"])

    def test_engine_efficiency_and_durability_match_flight_previews(self):
        self.fund()
        self.sql("UPDATE plane_model SET upgrade_slots = 3 WHERE id = (SELECT model_id FROM plane WHERE game_id = %s)",
                 (self.game_id,))

        def route():
            return next(row for row in self.client.get(self.root + "/routes").json["routes"]
                        if row["destination_ident"] == "EETN")

        before = route()
        for version, upgrade in enumerate(("performance_engine_tune", "winglet_aerodynamics", "reinforced_airframe"), 1):
            response = self.buy(upgrade, version)
            self.assertEqual(response.status_code, 200, response.json)
        self.assertEqual(self.buy("auxiliary_fuel_tanks", 4).json["code"], "UPGRADE_SLOTS_FULL")
        preview = route()
        self.assertLess(preview["flight_minutes"], before["flight_minutes"])
        self.assertLess(preview["fuel_required"], before["fuel_required"])
        self.assertLess(preview["condition_loss"], before["condition_loss"])
        flight = self.send("fly", {"destination_ident": "EETN"}, 4).json
        for field in ("flight_minutes", "fuel_required", "condition_loss"):
            self.assertEqual(flight["result"][field], preview[field])

    def test_levelling_an_installed_upgrade_does_not_need_an_extra_slot(self):
        self.fund()
        self.sql("UPDATE plane_model SET upgrade_slots = 1 WHERE id = (SELECT model_id FROM plane WHERE game_id = %s)",
                 (self.game_id,))
        self.assertEqual(self.buy("extended_cargo_pods", 1).status_code, 200)
        second = self.buy("extended_cargo_pods", 2)
        self.assertEqual(second.status_code, 200, second.json)
        self.assertEqual(self.buy("auxiliary_fuel_tanks", 3).json["code"], "UPGRADE_SLOTS_FULL")
        board = self.board()
        self.assertEqual((board["used_slots"], board["upgrade_slots"]), (1, 1))
        pods = next(upgrade for upgrade in board["upgrades"] if upgrade["code"] == "extended_cargo_pods")
        self.assertEqual(pods["level"], 2)
        self.assertTrue(pods["can_purchase"])
        self.assertIsNone(pods["restriction"])

    def test_quoted_stats_match_applied_state(self):
        self.fund()
        self.sql("UPDATE plane_model SET upgrade_slots = 5 WHERE id = (SELECT model_id FROM plane WHERE game_id = %s)",
                 (self.game_id,))
        for version, upgrade in enumerate(
                ("performance_engine_tune", "performance_engine_tune", "winglet_aerodynamics"), 1):
            quote = next(row for row in self.board()["upgrades"] if row["code"] == upgrade)
            expected = {stat["label"]: stat["next"] for stat in quote["stats"]}
            response = self.buy(upgrade, version)
            self.assertEqual(response.status_code, 200, response.json)
            plane = response.json["state"]["plane"]
            if "Cruise speed" in expected:
                self.assertAlmostEqual(plane["speed_kmh"], expected["Cruise speed"], places=2)
            if "Fuel burn" in expected:
                self.assertAlmostEqual(plane["fuel_burn_per_km"], expected["Fuel burn"], places=4)

    def test_upgrade_preserves_current_condition(self):
        self.fund()
        self.sql("UPDATE plane SET condition_pct = 37.5 WHERE game_id = %s", (self.game_id,))
        response = self.buy("reinforced_airframe", 1)
        self.assertEqual(response.status_code, 200, response.json)
        plane = response.json["state"]["plane"]
        self.assertEqual(plane["condition_pct"], 37.5)
        self.assertEqual(plane["wear_reduction_pct"], 4.0)
