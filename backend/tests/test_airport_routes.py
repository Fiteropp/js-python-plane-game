import sqlite3
import unittest
from unittest.mock import patch

import pymysql
from app import create_app


GAME_ID = "bf1bd8ee-2f13-40a3-890a-d09a6983c20a"


class Cursor:
    def __init__(self, database):
        self.cursor = database.cursor()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.cursor.close()

    def execute(self, query, params=()):
        self.cursor.execute(query.replace("%s", "?"), params)

    def fetchone(self):
        row = self.cursor.fetchone()
        return dict(row) if row else None

    def fetchall(self):
        return [dict(row) for row in self.cursor.fetchall()]


class Database:
    def __init__(self):
        self.connection = sqlite3.connect(":memory:")
        self.connection.row_factory = sqlite3.Row

    def cursor(self):
        return Cursor(self.connection)


class AirportRoutesTest(unittest.TestCase):
    def setUp(self):
        self.database = Database()
        self.sql = self.database.connection
        self.sql.executescript("""
            CREATE TABLE airport (ident TEXT, name TEXT, latitude_deg REAL, longitude_deg REAL);
            CREATE TABLE playable_airport (airport_ident TEXT, is_active INTEGER);
            CREATE TABLE game (id TEXT, location TEXT, game_time INTEGER, state_version INTEGER, status TEXT);
            CREATE TABLE delivery (id INTEGER, game_id TEXT, destination_ident TEXT, status TEXT);
            CREATE TABLE plane (game_id TEXT, fuel REAL, fuel_capacity REAL, fuel_burn_per_km REAL,
                                condition_pct REAL, speed_kmh REAL, status TEXT, id INTEGER DEFAULT 1);
            CREATE TABLE plane_upgrade (id INTEGER, condition_loss_reduction_pct REAL);
            CREATE TABLE plane_upgrade_installed (plane_id INTEGER, upgrade_id INTEGER, level INTEGER);
            CREATE TABLE airport_access (game_id TEXT, airport_ident TEXT, is_locked INTEGER,
                locked_until_game_time INTEGER, unlock_at_visit_seq INTEGER, lock_reason TEXT);
            CREATE TABLE airport_visit (game_id TEXT, sequence_no INTEGER, airport_ident TEXT, departed_at_game_time INTEGER);
            INSERT INTO airport VALUES ('EFHK', 'Helsinki', 60.3172, 24.9633),
                ('EETN', 'Tallinn', 59.4133, 24.8328), ('EVRA', 'Riga', 56.9236, 23.9711),
                ('EPWA', 'Warsaw', 52.1657, 20.9671), ('MISSING', 'No coordinates', NULL, NULL);
            INSERT INTO playable_airport VALUES ('EFHK', 1), ('EETN', 1), ('EVRA', 0), ('EPWA', 1), ('MISSING', 1);
        """)
        self.sql.execute("INSERT INTO game VALUES (?, 'EFHK', 10, 4, 'active')", (GAME_ID,))
        self.sql.execute("INSERT INTO plane VALUES (?, 100, 200, 0.1, 100, 300, 'active', 1)", (GAME_ID,))
        self.mock = patch("routes.airports.get_db", return_value=self.database)
        self.mock.start()
        self.auth_mock = patch("routes.airports._authorize_game")
        self.auth_mock.start()
        self.client = create_app().test_client()
        self.url = "/api/v1/games/" + GAME_ID + "/routes"

    def tearDown(self):
        self.mock.stop()
        self.auth_mock.stop()
        self.sql.close()

    def test_database_catalog_and_preview(self):
        catalog = self.client.get("/api/airports").json["airports"]
        self.assertEqual(len(catalog), 4)
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["state_version"], 4)
        routes = {route["destination_ident"]: route for route in response.json["routes"]}
        self.assertEqual(set(routes), {"EETN", "EVRA"})
        self.assertEqual(routes["EETN"]["fuel_required"], 15.08)
        self.assertEqual(routes["EETN"]["blocked_by"], [])
        self.assertIn("AIRPORT_UNAVAILABLE", routes["EVRA"]["blocked_by"])
        self.sql.execute("UPDATE airport SET name = 'New airport name' WHERE ident = 'EETN'")
        self.assertIn("New airport name", self.client.get(self.url).get_data(as_text=True))

    def test_fuel_and_game_resources(self):
        self.sql.execute("UPDATE plane SET fuel = 1, condition_pct = 49, fuel_burn_per_km = 0.2")
        route = next(r for r in self.client.get(self.url).json["routes"] if r["destination_ident"] == "EETN")
        self.assertEqual(route["fuel_required"], 30.2)
        self.assertIn("INSUFFICIENT_FUEL", route["blocked_by"])
        self.assertEqual(self.sql.execute("SELECT fuel FROM plane").fetchone()[0], 1)

    def test_delivery_route_reports_distance_and_airport_exclusions(self):
        self.sql.execute("INSERT INTO delivery VALUES (1, ?, 'EPWA', 'active')", (GAME_ID,))
        routes = {route["destination_ident"]: route for route in self.client.get(self.url).json["routes"]}
        self.assertIn("OUT_OF_RANGE", routes["EPWA"]["blocked_by"])
        self.assertGreater(routes["EPWA"]["distance_km"], 800)
        self.sql.execute("DELETE FROM playable_airport WHERE airport_ident = 'EPWA'")
        routes = {route["destination_ident"]: route for route in self.client.get(self.url).json["routes"]}
        self.assertIn("AIRPORT_UNAVAILABLE", routes["EPWA"]["blocked_by"])

    def test_timed_and_visit_restrictions(self):
        self.sql.execute("INSERT INTO airport_access VALUES (?, 'EETN', 1, 20, NULL, 'Recent departure')", (GAME_ID,))
        def tallinn():
            return next(r for r in self.client.get(self.url).json["routes"] if r["destination_ident"] == "EETN")
        self.assertIn("AIRPORT_LOCKED", tallinn()["blocked_by"])
        self.sql.execute("UPDATE game SET game_time = 20")
        self.assertNotIn("AIRPORT_LOCKED", tallinn()["blocked_by"])
        self.sql.execute("UPDATE airport_access SET locked_until_game_time = NULL, unlock_at_visit_seq = 2")
        self.assertIn("AIRPORT_LOCKED", tallinn()["blocked_by"])
        self.sql.execute("INSERT INTO airport_visit (game_id, sequence_no) VALUES (?, 2)", (GAME_ID,))
        self.assertNotIn("AIRPORT_LOCKED", tallinn()["blocked_by"])
        self.sql.execute("UPDATE airport_access SET unlock_at_visit_seq = NULL")
        self.assertIn("AIRPORT_LOCKED", tallinn()["blocked_by"])

    def test_missing_game_and_database_failure(self):
        self.assertEqual(self.client.get("/api/v1/games/invalid/routes").status_code, 400)
        self.sql.execute("DELETE FROM game")
        self.assertEqual(self.client.get(self.url).status_code, 404)
        with patch("routes.airports.get_db", side_effect=pymysql.OperationalError()):
            self.assertEqual(self.client.get(self.url).status_code, 503)
            self.assertEqual(self.client.get("/api/airports").status_code, 503)


if __name__ == "__main__":
    unittest.main()
