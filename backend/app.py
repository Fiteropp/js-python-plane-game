import os

import pymysql
from dotenv import load_dotenv
from flask import Flask, jsonify, request

from flight_fuel_calc.flight_distance import Fuel_consumption

load_dotenv()

app = Flask(__name__, static_folder="../frontend", static_url_path="")

def get_db():
    return pymysql.connect(
        host=os.getenv("DB_HOST", "127.0.0.1"),
        port=int(os.getenv("DB_PORT", 3306)),
        user=os.getenv("DB_USER", "dev"),
        password=os.getenv("DB_PASSWORD", "devpassword"),
        database=os.getenv("DB_NAME", "myapp"),
        cursorclass=pymysql.cursors.DictCursor,
    )

@app.get("/")
def index():
    return app.send_static_file("index.html")

@app.get("/api/health")
def health():
    try:
        conn = get_db()
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
        conn.close()
        return jsonify({"status": "ok", "database": "connected"})
    except Exception as e:
        return jsonify({"status": "error", "detail": str(e)}), 503

@app.get("/flight_distance/<departure_ident>/<destination_ident>")
def calculate_flight(departure_ident, destination_ident):
    try:
        conn = get_db()
        with conn.cursor() as cur:
            cur.execute("SELECT ident, latitude_deg, longitude_deg " \
            "FROM airport WHERE ident = %s",
            (departure_ident,))

            departure = cur.fetchone()

            cur.execute("SELECT ident, latitude_deg, longitude_deg " \
            "FROM airport WHERE ident = %s",
            (destination_ident,))

            destination = cur.fetchone()

            if departure is None:
                return jsonify({
                    "status": "error",
                    "detail": "Departure airport not found."
                    }), 404

            if destination is None:
                return jsonify({
                    "status": "error",
                    "detail": "Destination airport not found."
                }), 404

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
            condition_pct=condition_pct
        )

        res = flight.fuel()

        return jsonify({
            "status": "success",
            "result": res
        }), 200

    except (KeyError, ValueError, TypeError) as e:
        return jsonify({"status": "error", "detail": f"Invalid or missing parameter: {str(e)}"}), 400

    except Exception as e:
        return jsonify({"status": "error", "detail": str(e)}), 504

if __name__ == "__main__":
    # host="0.0.0.0" is required so Flask is reachable outside the Docker container
    app.run(host="0.0.0.0", port=5000, debug=True)
