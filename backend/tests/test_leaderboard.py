import uuid

import pymysql

from tests.test_actions import GameTestCase


class LeaderboardTests(GameTestCase):
    def sql(self, query, params=()):
        with pymysql.connect(**self.settings) as connection:
            with connection.cursor() as cursor:
                cursor.execute(query, params)
                result = cursor.lastrowid
            connection.commit()
        return result

    def add_account(self, *, name=None, active=1, local=0):
        username = "Pilot" + uuid.uuid4().hex[:12]
        return self.sql("""
            INSERT INTO player_account (username, display_name, secret_key_hash, is_active, is_local)
            VALUES (%s, %s, 'fixture-secret', %s, %s)
        """, (username, name, active, local))

    def add_save(self, player, money, reputation, status="active"):
        save = str(uuid.uuid4())
        self.sql("""
            INSERT INTO game (id, user_id, name, location, money, reputation, status)
            VALUES (%s, %s, 'Private save title', 'EFHK', %s, %s, %s)
        """, (save, player, money, reputation, status))
        self.sql("""
            INSERT INTO plane (game_id, model_id, cargo_capacity, fuel_capacity, speed_kmh, fuel_burn_per_km)
            SELECT %s, model_id, cargo_capacity, fuel_capacity, speed_kmh, fuel_burn_per_km
            FROM plane WHERE game_id = %s
        """, (save, self.game_id))
        return save

    def add_delivery(self, save, status, outcome=None):
        self.sql("""
            INSERT INTO delivery (game_id, plane_id, origin_ident, destination_ident,
                                  status, outcome, time_limit, offered_at_game_time)
            SELECT p.game_id, p.id, 'EFHK', 'EETN', %s, %s, 60, 0
            FROM plane p WHERE p.game_id = %s
        """, (status, outcome, save))

    def setUp(self):
        super().setUp()
        self.sql("DELETE FROM player_account WHERE is_local = 0")
        self.public = self.app.test_client()

    def test_best_save_per_category_and_public_fields(self):
        alice = self.add_account(name="<img src=x onerror=alert(1)>")
        bob = self.add_account(name="Bob")
        money_save = self.add_save(alice, 900, 12, "lost")
        delivery_save = self.add_save(alice, 300, 65, "won")
        bob_save = self.add_save(bob, 700, 40)
        self.add_save(self.add_account(name="Inactive", active=0), 9999, 100)
        self.add_save(self.add_account(name="Local", local=1), 9999, 100)
        for status, outcome in [("completed", "on_time"), ("completed", "late"), ("active", None),
                                ("expired", None), ("failed", None), ("offered", None)]:
            self.add_delivery(delivery_save, status, outcome)
        self.add_delivery(money_save, "completed", "on_time")
        self.add_delivery(bob_save, "completed", "late")

        # Each row now reports a pilot's best money, reputation and delivery count
        # across all their saves; only the ranking order depends on the sort.
        for sort, expected in {
            "money": [(900, 65, 2), (700, 40, 1)],
            "reputation": [(900, 65, 2), (700, 40, 1)],
            "deliveries": [(900, 65, 2), (700, 40, 1)],
        }.items():
            response = self.public.get(f"/api/leaderboard?sort={sort}")
            self.assertEqual(response.status_code, 200, response.json)
            self.assertIn("no-store", response.headers["Cache-Control"])
            rows = response.json["entries"]
            self.assertEqual([(row["money"], row["reputation"], row["completed_deliveries"]) for row in rows], expected)
            self.assertEqual([row["rank"] for row in rows], [1, 2])
            self.assertEqual(rows[0]["display_name"], "<img src=x onerror=alert(1)>")
            self.assertEqual(set(rows[0]), {"rank", "display_name", "money", "reputation",
                                           "completed_deliveries", "is_current_player"})
            self.assertIsNone(response.json["current_player"])

    def test_ties_pagination_and_authenticated_position(self):
        first = self.add_account(name="First")
        second = self.public.post("/api/account/register_username", json={"username": "SecondPilot"}).json
        self.add_save(first, 500, 10)
        self.add_save(first, 499, 99)
        user = self.app.test_client()
        headers = {"Authorization": "Bearer " + second["plain_key"]}
        self.assertEqual(user.post("/api/v1/games", json={}, headers=headers).status_code, 201)
        self.sql("""
            UPDATE game g JOIN player_account p ON p.id = g.user_id
            SET g.money = 500 WHERE p.username = 'SecondPilot'
        """)
        first_page = self.public.get("/api/leaderboard?limit=1", headers=headers).json
        self.assertEqual(first_page["next_offset"], 1)
        self.assertEqual(first_page["entries"][0]["display_name"], "First")
        self.assertEqual(first_page["current_player"]["rank"], 2)
        self.assertTrue(first_page["current_player"]["is_current_player"])
        second_page = self.public.get("/api/leaderboard?limit=1&offset=1", headers=headers).json
        self.assertEqual(second_page["entries"], [first_page["current_player"]])
        self.assertIsNone(second_page["next_offset"])
        guest = self.public.get("/api/leaderboard", headers={"Authorization": "Bearer invalid"}).json
        self.assertIsNone(guest["current_player"])
        self.assertTrue(all(not row["is_current_player"] for row in guest["entries"]))

    def test_each_column_shows_pilot_best_across_saves(self):
        pilot = self.add_account(name="Pilot")
        rich = self.add_save(pilot, 9000, 0)
        poor = self.add_save(pilot, 100, 75)
        self.add_delivery(rich, "completed", "on_time")
        self.add_delivery(poor, "completed", "late")
        self.add_delivery(poor, "completed", "on_time")
        for sort in ("money", "reputation", "deliveries"):
            row = self.public.get(f"/api/leaderboard?sort={sort}").json["entries"][0]
            self.assertEqual((row["money"], row["reputation"], row["completed_deliveries"]),
                             (9000, 75, 2), sort)

    def test_empty_and_invalid_parameters(self):
        self.assertEqual(self.public.get("/api/leaderboard").json["entries"], [])
        for query in ("sort=money%20DESC", "sort=", "limit=-1", "limit=51", "limit=1.5",
                      "offset=-1", "offset=2147483648", "offset=1%20OR%201%3D1"):
            self.assertEqual(self.public.get(f"/api/leaderboard?{query}").status_code, 400, query)
