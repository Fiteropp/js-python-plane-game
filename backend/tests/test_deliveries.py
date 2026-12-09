import uuid
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from threading import Barrier

import pymysql

from tests.test_actions import GameTestCase


class DeliveryOfferTests(GameTestCase):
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
