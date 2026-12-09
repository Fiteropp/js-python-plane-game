import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from threading import Barrier
from unittest.mock import patch

import pymysql

from tests.test_actions import GameTestCase


class DeliveryOfferTests(GameTestCase):
    def setUp(self):
        # Settlement fixtures need a predictable destination across offer refreshes.
        shuffle = patch("services.deliveries.shuffle", side_effect=lambda airports: None)
        shuffle.start()
        self.addCleanup(shuffle.stop)
        super().setUp()

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        with pymysql.connect(**cls.settings) as connection:
            with connection.cursor() as cursor:
                cursor.execute("""
                    INSERT INTO airport VALUES
                    ('EEEI', 'Ämari', 59.26029968261719, 24.208499908447266),
                    ('ESSA', 'Stockholm', 59.6519, 17.9186),
                    ('EVRA', 'Riga', 56.9236, 23.9711),
                    ('EFTU', 'Turku', 60.5141, 22.2628),
                    ('EFMA', 'Mariehamn', 60.1222, 19.8982),
                    ('KJFK', 'New York', 40.6413, -73.7781)
                """)
                cursor.execute("""
                    INSERT INTO playable_airport
                        (airport_ident, fuel_buy_price, fuel_sell_price, today_date, week_start_date, is_active)
                    SELECT ident, 1, 1, CURRENT_DATE(), CURRENT_DATE(), 1 FROM airport
                """)
                seed = Path(__file__).resolve().parents[1] / "db" / "05_item.sql"
                cursor.execute(seed.read_text(encoding="utf-8-sig"))
                while cursor.nextset():
                    pass
            connection.commit()

    def sql(self, stmt, params=()):
        with pymysql.connect(**self.settings) as connection:
            with connection.cursor() as cursor:
                cursor.execute(stmt, params)
                rows = cursor.fetchall()
            connection.commit()
        return rows

    def offers(self):
        response = self.client.get(f"/api/v1/games/{self.game_id}/deliveries")
        self.assertEqual(response.status_code, 200)
        return response.json["offers"]

    def command(self, kind, params, version=1, command_id=None, client=None):
        return (client or self.client).post(
            f"/api/v1/games/{self.game_id}/commands", headers=self.auth_headers,
            json={"command_id": command_id or uuid.uuid4().hex, "type": kind,
                  "params": params, "expected_version": version},
        )

    def accept_at(self, destination, version):
        offer = next(offer for offer in self.offers() if offer["destination"] == destination)
        accepted = self.command("accept_delivery", {"delivery_id": offer["id"]}, version=version)
        self.assertEqual(accepted.status_code, 200, accepted.json)
        return offer

    def test_arrival_settles_all_matching_orders_and_releases_only_their_cargo(self):
        first = self.accept_at("EEEI", 1)
        second = self.accept_at("EEEI", 2)
        elsewhere = self.offers()[1]
        self.assertNotEqual(elsewhere["destination"], "EEEI")
        self.accept_at(elsewhere["destination"], 3)
        self.sql("""
            INSERT INTO plane_inventory (plane_id, item_id, quantity)
            SELECT d.plane_id, di.item_id, 1 FROM delivery d JOIN delivery_item di ON di.delivery_id = d.id
            WHERE d.id = %s
        """, (first["id"],))
        self.sql("UPDATE game SET reputation = 95 WHERE id = %s", (self.game_id,))
        self.sql("""
            UPDATE player_account p JOIN game g ON g.user_id = p.id SET p.is_local = 0 WHERE g.id = %s
        """, (self.game_id,))
        before = self.state()
        self.assertEqual(self.client.get("/api/leaderboard?sort=deliveries").json["current_player"]["completed_deliveries"], 0)
        self.sql("UPDATE plane SET cargo_capacity = %s WHERE game_id = %s",
                 (before["cargo"]["occupied_slots"], self.game_id))
        self.assertEqual(self.state()["active_deliveries"], before["active_deliveries"])
        barrier = Barrier(2, timeout=10)

        def land(_):
            with self.app.test_client() as client:
                barrier.wait()
                return self.command("fly", {"destination_ident": "EEEI"}, version=4,
                                    command_id="settle_shared_destination", client=client)

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(land, range(2)))
        self.assertEqual([response.status_code for response in responses], [200, 200])
        self.assertEqual(responses[0].json, responses[1].json)
        flight = responses[0].json
        state = flight["state"]
        events = flight["result"]["delivery_events"]
        self.assertEqual({event["delivery_id"] for event in events}, {first["id"], second["id"]})
        self.assertTrue(all(event["outcome"] == "on_time" for event in events))
        paid = round(first["reward_money"] + second["reward_money"], 2)
        self.assertEqual(state["money"], round(before["money"] + paid, 2))
        self.assertEqual(state["cumulative_income"], paid)
        ranked = self.client.get("/api/leaderboard?sort=deliveries").json["current_player"]
        self.assertEqual((ranked["completed_deliveries"], ranked["money"], ranked["reputation"]),
                         (2, state["money"], state["reputation"]))
        self.assertEqual(state["reputation"], 100)
        self.assertEqual(sum(event["reputation_delta"] for event in events), 5)
        self.assertEqual(self.state(), state)
        self.assertEqual([row["id"] for row in state["active_deliveries"]], [elsewhere["id"]])
        self.assertEqual(state["cargo"]["items"], [
            item for item in before["cargo"]["items"] if item["delivery_id"] not in {first["id"], second["id"]}
        ])
        released = sum(event["cargo_slots_released"] for event in events)
        self.assertEqual(state["cargo"]["occupied_slots"], before["cargo"]["occupied_slots"] - released)
        saved = self.sql("""
            SELECT d.status, d.outcome, d.completed_at_game_time, d.deadline_game_time,
                   d.accepted_at_game_time, COUNT(di.item_id) AS manifest_rows
            FROM delivery d JOIN delivery_item di ON di.delivery_id = d.id
            WHERE d.id IN (%s, %s)
            GROUP BY d.id, d.status, d.outcome, d.completed_at_game_time,
                     d.deadline_game_time, d.accepted_at_game_time
        """, (first["id"], second["id"]))
        self.assertEqual(len(saved), 2)
        for row in saved:
            self.assertEqual(row, {"status": "completed", "outcome": "on_time", "manifest_rows": 1,
                                   "completed_at_game_time": state["game_time"],
                                   "deadline_game_time": first["time_limit"], "accepted_at_game_time": 0})
        history = self.client.get(f"/api/v1/games/{self.game_id}/history").json["receipts"][-1]
        self.assertEqual(history["events"][1:], events)
        self.assertEqual((history["changes"]["money"], history["changes"]["reputation"]), (paid, 5))
        available = self.client.get(f"/api/v1/games/{self.game_id}/deliveries").json
        self.assertEqual(available["cargo_available"], released)
        self.assertTrue(available["offers"])
        self.accept_at(available["offers"][0]["destination"], 5)

    def test_exact_deadline_and_late_arrival_in_the_same_flight(self):
        first = self.accept_at("EEEI", 1)
        second = self.accept_at("EEEI", 2)
        self.sql("UPDATE game SET reputation = 20 WHERE id = %s", (self.game_id,))
        self.sql("UPDATE delivery SET reward_money = 301.01 WHERE id = %s", (second["id"],))
        route = next(route for route in self.client.get(f"/api/v1/games/{self.game_id}/routes").json["routes"]
                     if route["destination_ident"] == "EEEI")
        exact = route["flight_minutes"]
        self.sql("UPDATE delivery SET deadline_game_time = %s WHERE id = %s", (exact, first["id"]))
        self.sql("UPDATE delivery SET deadline_game_time = %s WHERE id = %s", (exact - 1, second["id"]))
        response = self.command("fly", {"destination_ident": "EEEI"}, version=3)
        self.assertEqual(response.status_code, 200, response.json)
        state = response.json["state"]
        self.assertEqual(state["game_time"], exact)
        events = response.json["result"]["delivery_events"]
        self.assertEqual([(event["type"], event["delivery_id"]) for event in events],
                         [("delivery_overdue", second["id"]), ("delivery_completed", second["id"]),
                          ("delivery_completed", first["id"])])
        self.assertEqual(events[0]["reputation_delta"], -10)
        self.assertEqual((events[1]["outcome"], events[1]["paid_money"], events[1]["reputation_delta"]),
                         ("late", 150.51, 0))
        self.assertEqual((events[2]["outcome"], events[2]["paid_money"]), ("on_time", first["reward_money"]))
        self.assertEqual(state["reputation"], 20)
        self.assertEqual(state["active_deliveries"], [])

    def test_wait_and_repair_apply_independent_penalties_once_and_keep_cargo(self):
        first, second = self.offers()[:2]
        self.accept_at(first["destination"], 1)
        self.accept_at(second["destination"], 2)
        self.sql("UPDATE delivery SET deadline_game_time = 1 WHERE id = %s", (first["id"],))
        self.sql("UPDATE delivery SET deadline_game_time = 30 WHERE id = %s", (second["id"],))
        self.sql("UPDATE game SET reputation = 13 WHERE id = %s", (self.game_id,))
        self.sql("UPDATE plane SET condition_pct = 90 WHERE game_id = %s", (self.game_id,))
        before = self.state()
        exact = self.command("wait", {"minutes": 1}, version=3).json
        self.assertNotIn("delivery_events", exact["result"])
        wait = self.command("wait", {"minutes": 1}, version=4, command_id="deadline_wait").json
        self.assertEqual(wait["result"]["delivery_events"][0]["delivery_id"], first["id"])
        self.assertEqual(wait["state"]["reputation"], 3)
        self.assertEqual(self.command("wait", {"minutes": 1}, version=4, command_id="deadline_wait").json, wait)
        repair = self.command("repair", {"points": "1"}, version=5, command_id="deadline_repair").json
        self.assertEqual(repair["state"]["game_time"], 62)
        self.assertEqual(len(repair["result"]["delivery_events"]), 1)
        event = repair["result"]["delivery_events"][0]
        self.assertEqual((event["delivery_id"], event["reputation_delta"]), (second["id"], -3))
        self.assertEqual(repair["state"]["reputation"], 0)
        self.assertEqual(repair["state"]["cargo"], before["cargo"])
        self.assertTrue(all(row["penalty_applied"] for row in repair["state"]["active_deliveries"]))
        again = self.command("wait", {"minutes": 1}, version=6).json
        self.assertNotIn("delivery_events", again["result"])
        self.assertEqual(again["state"]["reputation"], 0)
        later = self.command("fly", {"destination_ident": first["destination"]}, version=7).json
        self.assertEqual([(event["type"], event["outcome"]) for event in later["result"]["delivery_events"]],
                         [("delivery_completed", "late")])
        self.assertEqual([row["id"] for row in later["state"]["active_deliveries"]], [second["id"]])

    def test_failed_commit_rolls_back_arrival_payment_and_unloading(self):
        self.accept_at("EEEI", 1)
        before = self.state()
        self.sql("""
            CREATE TRIGGER reject_delivery_result BEFORE INSERT ON action_log
            FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'storage failure'
        """)
        try:
            response = self.command("fly", {"destination_ident": "EEEI"}, version=2)
            self.assertEqual(response.status_code, 503)
            self.assertEqual(self.state(), before)
        finally:
            self.sql("DROP TRIGGER reject_delivery_result")

    def test_creation_quotes_three_distinct_real_routes_and_get_is_read_only(self):
        offers = self.offers()
        self.assertEqual(len(offers), 3)
        self.assertEqual(self.initial["delivery_offer_count"], 3)
        self.assertEqual(len({offer["destination"] for offer in offers}), 3)
        routes = self.client.get(f"/api/v1/games/{self.game_id}/routes").json["routes"]
        by_airport = {route["destination_ident"]: route for route in routes}
        for offer in offers:
            route = by_airport[offer["destination"]]
            distance = Decimal(str(route["distance_km"]))
            reward = (250 + Decimal("1.5") * distance).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            self.assertLessEqual(distance, 800)
            self.assertEqual(offer["reward_money"], float(reward))
            self.assertEqual(offer["reward_reputation"], 10)
            self.assertEqual(offer["time_limit"], route["flight_minutes"] + 60)
            self.assertEqual(offer["expires_at_game_time"], 120)
            self.assertEqual(len(offer["cargo"]), 1)
            self.assertGreater(offer["total_weight_kg"], 0)
        self.assertEqual(self.offers(), offers)

    def test_wait_refreshes_at_expiry_and_arrival_changes_origin(self):
        original = {offer["id"] for offer in self.offers()}
        response = self.command("wait", {"minutes": 119})
        self.assertEqual(response.status_code, 200)
        self.assertEqual({offer["id"] for offer in self.offers()}, original)
        response = self.command("wait", {"minutes": 1}, version=2)
        self.assertEqual(response.status_code, 200)
        renewed = self.offers()
        self.assertTrue(original.isdisjoint(offer["id"] for offer in renewed))
        old = self.command("accept_delivery", {"delivery_id": next(iter(original))}, version=3)
        self.assertEqual(old.json["code"], "DELIVERY_UNAVAILABLE")
        airport = renewed[0]["destination"]
        response = self.command("fly", {"destination_ident": airport}, version=3)
        self.assertEqual(response.status_code, 200)
        arrived = self.offers()
        self.assertTrue(arrived)
        self.assertTrue(all(offer["origin"] == airport and offer["destination"] != "EFHK" for offer in arrived))

    def test_requires_owner_and_current_cargo_space(self):
        url = f"/api/v1/games/{self.game_id}"
        self.assertEqual(self.app.test_client().get(url + "/deliveries").status_code, 401)
        other = self.app.test_client().post(
            "/api/v1/games", json={"username": "Other pilot"}, headers={"Idempotency-Key": str(uuid.uuid4())},
        ).json
        other_auth = {"Authorization": "Bearer " + other["plain_key"]}
        self.assertEqual(self.app.test_client().get(url + "/deliveries", headers=other_auth).status_code, 403)
        offer = self.offers()[0]
        self.assertEqual(self.app.test_client().post(url + "/commands", headers=other_auth, json={
            "command_id": "forbidden", "type": "accept_delivery", "expected_version": 1,
            "params": {"delivery_id": offer["id"]},
        }).status_code, 403)
        self.sql("UPDATE plane SET cargo_capacity = 0 WHERE game_id = %s", (self.game_id,))
        self.assertEqual(self.command("accept_delivery", {"delivery_id": offer["id"]}).json["code"],
                         "DELIVERY_CARGO_CAPACITY")
        self.sql("UPDATE game SET game_time = 120 WHERE id = %s", (self.game_id,))
        self.assertEqual(self.offers(), [])
        self.assertEqual(self.command("accept_delivery", {"delivery_id": offer["id"]}).json["code"],
                         "DELIVERY_UNAVAILABLE")
        self.assertEqual(self.sql("SELECT DISTINCT status FROM delivery WHERE game_id = %s", (self.game_id,)),
                         [{"status": "offered"}])

    def test_tallinn_to_amari_is_an_offer_and_a_legal_flight(self):
        response = self.command("fly", {"destination_ident": "EETN"})
        self.assertEqual(response.status_code, 200, response.json)
        offer = next(offer for offer in self.offers() if offer["destination"] == "EEEI")
        route = next(route for route in self.client.get(f"/api/v1/games/{self.game_id}/routes").json["routes"]
                     if route["destination_ident"] == "EEEI")
        self.assertEqual(route["distance_km"], 39.28)
        self.assertEqual(route["blocked_by"], [])
        self.assertEqual(offer["time_limit"], route["flight_minutes"] + 60)
        self.assertEqual(self.command("fly", {"destination_ident": "EEEI"}, version=2).status_code, 200)

    def test_three_accepts_preserve_offers_manifests_rewards_and_deadlines(self):
        offers = self.offers()
        expected_slots = 0
        by_id = {}
        version = 1
        for index, offer in enumerate(offers):
            if index:
                wait = self.command("wait", {"minutes": index}, version=version)
                self.assertEqual(wait.status_code, 200)
                version += 1
            response = self.command("accept_delivery", {"delivery_id": offer["id"]}, version=version)
            self.assertEqual(response.status_code, 200, response.json)
            state = response.json["state"]
            version = state["state_version"]
            delivery = next(row for row in state["active_deliveries"] if row["id"] == offer["id"])
            self.assertEqual(delivery["reward_money"], offer["reward_money"])
            self.assertEqual(delivery["accepted_at_game_time"], state["game_time"])
            self.assertEqual(delivery["deadline_game_time"], state["game_time"] + offer["time_limit"])
            by_id[offer["id"]] = delivery
            self.assertEqual({row["id"]: row for row in state["active_deliveries"]}, by_id)
            board = self.client.get(f"/api/v1/games/{self.game_id}/deliveries").json
            self.assertTrue({row["id"] for row in offers[index + 1:]} <= {row["id"] for row in board["offers"]})
            self.assertGreater(state["delivery_offer_count"], 0)
            expected_slots += sum(item["quantity"] * item["cargo_size"] for item in offer["cargo"])
            self.assertEqual(state["cargo"]["occupied_slots"], expected_slots)
            self.assertEqual(board["cargo_available"], board["cargo_capacity"] - expected_slots)
        self.assertEqual(self.state()["active_deliveries"], state["active_deliveries"])
        self.assertEqual({item["delivery_id"] for item in state["cargo"]["items"]}, set(by_id))
        self.assertEqual(len(state["cargo"]["items"]), 3)
        duplicate = self.command("accept_delivery", {"delivery_id": offers[0]["id"]}, version=version)
        self.assertEqual(duplicate.json["code"], "DELIVERY_UNAVAILABLE")

    def test_concurrent_accepts_cannot_exceed_combined_capacity(self):
        offers = self.offers()
        self.sql("""
            INSERT INTO plane_inventory (plane_id, item_id, quantity)
            SELECT d.plane_id, di.item_id, 1 FROM delivery d JOIN delivery_item di ON di.delivery_id = d.id
            WHERE d.id = %s
        """, (offers[0]["id"],))
        sizes = [sum(item["quantity"] * item["cargo_size"] for item in offer["cargo"]) for offer in offers[:2]]
        capacity = sizes[0] + max(sizes)
        self.sql("UPDATE plane SET cargo_capacity = %s WHERE game_id = %s", (capacity, self.game_id))
        barrier = Barrier(2, timeout=10)

        def accept(offer):
            with self.app.test_client() as client:
                barrier.wait()
                return self.command("accept_delivery", {"delivery_id": offer["id"]},
                                    command_id="accept_" + offer["id"], client=client)

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(accept, offers[:2]))
        self.assertEqual(sorted(response.status_code for response in responses), [200, 409])
        winner = next(response.json for response in responses if response.status_code == 200)
        active = winner["state"]["active_delivery"]
        offer = next(offer for offer in offers if offer["id"] == active["id"])
        self.assertEqual(active["accepted_at_game_time"], 0)
        self.assertEqual(active["deadline_game_time"], offer["time_limit"])
        self.assertEqual(self.state()["active_deliveries"], [active])
        cargo = winner["state"]["cargo"]
        slots = sum(item["quantity"] * item["cargo_size"] for item in offer["cargo"])
        self.assertEqual(cargo["occupied_slots"], slots + sizes[0])
        self.assertLessEqual(cargo["occupied_slots"], capacity)
        self.assertEqual(self.state()["cargo"], cargo)
        self.assertEqual([(item["source"], item["delivery_id"]) for item in cargo["items"]],
                         [("delivery", offer["id"]), ("inventory", None)])
        board = self.client.get(f"/api/v1/games/{self.game_id}/deliveries").json
        self.assertEqual(board["cargo_available"], capacity - slots - sizes[0])
        other = next(candidate for candidate in offers[:2] if candidate["id"] != offer["id"])
        second = self.command("accept_delivery", {"delivery_id": other["id"]}, version=2)
        self.assertEqual(second.json["code"], "DELIVERY_CARGO_CAPACITY")
        replay = self.command("accept_delivery", {"delivery_id": offer["id"]}, command_id="accept_" + offer["id"])
        self.assertEqual(replay.json, winner)
        statuses = self.sql("SELECT status FROM delivery WHERE game_id = %s AND status = 'active'", (self.game_id,))
        self.assertEqual(statuses, [{"status": "active"}])
