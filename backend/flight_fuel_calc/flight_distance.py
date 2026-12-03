
# Implement reusable functions for calculating flight distance and fuel consumption according to the approved game rules. --done
# Calculate the required amount of fuel before departure and validate whether the aircraft has enough fuel to complete the selected flight.

# plane.fuel
# plane.fuel_capacity

# speed_kmh
# fuel_burn_per_km
# total_distance_km
# condition_pct

# a = sin²((lat2-lat1)/2) + cos(lat1)*cos(lat2)*sin²((lon2-lon1)/2)
# d = round2(2 * 6371 * asin(sqrt(clamp(a, 0, 1))))

# latin1_swedish_ci
# latitude_deg
# longitude_deg

import math

class Calculate_dist:
    def __init__(self, departure, destination):
        self.departure = departure
        self.destination = destination

    def dist(self):

        lat1 = math.radians(self.departure["latitude_deg"])
        lon1 = math.radians(self.departure["longitude_deg"])

        lat2 = math.radians(self.destination["latitude_deg"])
        lon2 = math.radians(self.destination["longitude_deg"])

        a = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
        a = max(0, min(a, 1))

        dist = 2 * 6371 * math.asin(math.sqrt(a))

        return math.floor(dist * 100 + 0.5) / 100

class Fuel_consumption(Calculate_dist):

    def __init__(self, departure, destination, plane_fuel, fuel_capacity, fuel_burn_per_km, condition_pct, normal_multiplier=1.00, damaged_multiplier=1.25, normal_speed=300, damaged_speed=240):

        super().__init__(departure, destination)

        self.plane_fuel = plane_fuel
        self.fuel_capacity = fuel_capacity
        self.fuel_burn_per_km = fuel_burn_per_km
        self.condition_pct = condition_pct

        self.normal_multiplier = normal_multiplier
        self.damaged_multiplier = damaged_multiplier

        self.normal_speed = normal_speed
        self.damaged_speed = damaged_speed

    def fuel(self):

        dist = super().dist()

        if self.condition_pct >= 50:
            k = self.normal_multiplier
            speed_kmh = self.normal_speed

        elif self.condition_pct > 0:
            k = self.damaged_multiplier
            speed_kmh = self.damaged_speed

        elif self.condition_pct == 0:
            return {
                "can_depart": False,
                "message": "Aircraft condition is 0%."
            }

        fuel_required = math.ceil((5 + self.fuel_burn_per_km * dist * k) * 100 - 1e-10) / 100

        has_enough_fuel = self.plane_fuel >= fuel_required

        return {
            "distance": dist,
            "fuel_required": fuel_required,
            "fuel_available": self.plane_fuel,
            "fuel_remaining": round(self.plane_fuel - fuel_required, 2) if has_enough_fuel else self.plane_fuel,
            "speed": speed_kmh,
            "can_depart": has_enough_fuel
        }
    


