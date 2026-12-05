import os

from flask import Flask, request

from config import Config
from extensions import close_db, get_db
from routes import account_bp, health_bp
from routes.airports import airports_bp
from flight_fuel_calc.flight_distance import Fuel_consumption


def create_app():
    app = Flask(__name__, static_folder="../frontend", static_url_path="")
    app.config.from_object(Config)

    app.register_blueprint(health_bp, url_prefix="/api")
    app.register_blueprint(account_bp, url_prefix="/api/account")
    app.register_blueprint(airports_bp, url_prefix="/api")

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
                    "SELECT ident, latitude_deg, longitude_deg FROM airport WHERE ident = %s",
                    (departure_ident,),
                )
                departure = cur.fetchone()

                cur.execute(
                    "SELECT ident, latitude_deg, longitude_deg FROM airport WHERE ident = %s",
                    (destination_ident,),
                )
                destination = cur.fetchone()

                if departure is None:
                    return {"status": "error", "detail": "Departure airport not found."}, 404

                if destination is None:
                    return {"status": "error", "detail": "Destination airport not found."}, 404

            plane_fuel = float(request.args["plane_fuel"])
            fuel_capacity = float(request.args["fuel_capacity"])
            fuel_burn_per_km = float(request.args["fuel_burn_per_km"])
            condition_pct = float(request.args["condition_pct"])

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
        except Exception as e:
            return {"status": "error", "detail": str(e)}, 504

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
