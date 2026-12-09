import pymysql
from flask import Flask, jsonify, request

from config import Config
from extensions import close_db, get_db
from routes import account_bp, health_bp, games_bp, leaderboard_bp
from routes.airports import airports_bp
from flight_fuel_calc.flight_distance import Fuel_consumption


def create_app():
    app = Flask(__name__, static_folder="../frontend", static_url_path="")
    app.config.from_object(Config)

    app.register_blueprint(health_bp, url_prefix="/api")
    app.register_blueprint(account_bp, url_prefix="/api/account")
    app.register_blueprint(games_bp, url_prefix="/api/v1")
    app.register_blueprint(airports_bp, url_prefix="/api")
    app.register_blueprint(leaderboard_bp, url_prefix="/api")

    app.teardown_appcontext(close_db)

    @app.get("/")
    def index():
        return app.send_static_file("index.html")

    @app.get("/flight_distance/<departure_ident>/<destination_ident>")
    def calculate_flight(departure_ident, destination_ident):
        try:
            conn = get_db()
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT ident, latitude_deg, longitude_deg FROM airport WHERE ident IN (%s, %s)",
                    (departure_ident, destination_ident),
                )
                rows = cur.fetchall()
                departure = next((r for r in rows if r["ident"] == departure_ident), None)
                destination = next((r for r in rows if r["ident"] == destination_ident), None)

                if departure is None:
                    return {"status": "error", "detail": "Departure airport not found."}, 404

                if destination is None:
                    return {"status": "error", "detail": "Destination airport not found."}, 404

            plane_fuel = float(request.args["plane_fuel"])
            fuel_capacity = float(request.args["fuel_capacity"])
            fuel_burn_per_km = float(request.args["fuel_burn_per_km"])
            condition_pct = float(request.args["condition_pct"])

            # Input validation
            if not (0 <= condition_pct <= 100):
                return {"status": "error", "detail": "condition_pct must be between 0 and 100"}, 400
            if fuel_capacity < 0:
                return {"status": "error", "detail": "fuel_capacity must be non-negative"}, 400
            if fuel_burn_per_km < 0:
                return {"status": "error", "detail": "fuel_burn_per_km must be non-negative"}, 400
            if plane_fuel < 0:
                return {"status": "error", "detail": "plane_fuel must be non-negative"}, 400

            flight = Fuel_consumption(
                departure=departure,
                destination=destination,
                plane_fuel=plane_fuel,
                fuel_capacity=fuel_capacity,
                fuel_burn_per_km=fuel_burn_per_km,
                condition_pct=condition_pct,
            )

            res = flight.fuel()

            return {"status": "success", "result": res}, 200
        except (KeyError, ValueError, TypeError) as e:
            return {"status": "error", "detail": f"Invalid or missing parameter: {str(e)}"}, 400
        except pymysql.MySQLError:
            app.logger.exception("Database error calculating flight distance")
            return {"status": "error", "detail": "database error"}, 503
        except Exception:
            app.logger.exception("Unexpected error calculating flight distance")
            return {"status": "error", "detail": "internal server error"}, 500

    return app


app = create_app()


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
