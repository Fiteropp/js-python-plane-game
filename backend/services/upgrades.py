from decimal import Decimal, ROUND_HALF_UP
import re

from services.actions import ActionError


BONUSES = {
    "cargo_capacity": ("cargo_capacity_bonus", "Cargo capacity", "slots"),
    "fuel_capacity": ("fuel_capacity_bonus", "Fuel capacity", "L"),
    "speed_kmh": ("speed_bonus_pct", "Cruise speed", "km/h"),
    "fuel_burn_per_km": ("fuel_efficiency_bonus_pct", "Fuel burn", "L/km"),
    "wear_reduction_pct": ("condition_loss_reduction_pct", "Wear reduction", "%"),
}


def _effective(plane, upgrades):
    totals = {
        key: sum(row[field] * row["level"] for row in upgrades)
        for key, (field, _, _) in BONUSES.items()
    }
    return {
        "cargo_capacity": plane["base_cargo_capacity"] + totals["cargo_capacity"],
        "fuel_capacity": plane["base_fuel_capacity"] + totals["fuel_capacity"],
        "speed_kmh": (plane["base_speed_kmh"] * (1 + Decimal(totals["speed_kmh"]) / 100))
        .quantize(Decimal("0.01"), rounding=ROUND_HALF_UP),
        "fuel_burn_per_km": (plane["base_fuel_burn_per_km"] * (1 - Decimal(totals["fuel_burn_per_km"]) / 100))
        .quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP),
        "wear_reduction_pct": totals["wear_reduction_pct"],
    }


def read_wear_reduction(cursor, game_id):
    cursor.execute("""
        SELECT COALESCE(SUM(i.level * u.condition_loss_reduction_pct), 0) AS reduction
        FROM plane p JOIN plane_upgrade_installed i ON i.plane_id = p.id
        JOIN plane_upgrade u ON u.id = i.upgrade_id WHERE p.game_id = %s
    """, (game_id,))
    return Decimal(str(cursor.fetchone()["reduction"]))


def _read_context(cursor, game_id):
    cursor.execute("""
        SELECT p.id, p.name, p.status, p.condition_pct, p.fuel, p.cargo_capacity, p.fuel_capacity,
               p.speed_kmh, p.fuel_burn_per_km, m.name AS model_name, m.upgrade_slots,
               m.base_cargo_capacity, m.base_fuel_capacity, m.base_speed_kmh, m.base_fuel_burn_per_km,
               g.money, g.status AS game_status, g.state_version
        FROM game g JOIN plane p ON p.game_id = g.id JOIN plane_model m ON m.id = p.model_id
        WHERE g.id = %s
    """, (game_id,))
    plane = cursor.fetchone()
    if not plane:
        raise ActionError("AIRCRAFT_UNAVAILABLE", "This game has no aircraft.", 404)
    cursor.execute("""
        SELECT u.*, COALESCE(i.level, 0) AS level
        FROM plane_upgrade u LEFT JOIN plane_upgrade_installed i ON i.upgrade_id = u.id AND i.plane_id = %s
        WHERE u.active = 1 OR i.level IS NOT NULL ORDER BY u.id
    """, (plane["id"],))
    return plane, [{**row, "level": int(row["level"])} for row in cursor.fetchall()]


def _restriction(plane, upgrade, used_slots, resulting):
    if plane["game_status"] != "active":
        return "GAME_FINISHED", "This game has ended."
    if plane["status"] != "active" or plane["condition_pct"] <= 0:
        return "AIRCRAFT_UNAVAILABLE", "The aircraft is not available for upgrades."
    if not upgrade["active"]:
        return "UPGRADE_UNAVAILABLE", "This upgrade is no longer for sale."
    if upgrade["level"] >= upgrade["max_level"]:
        return "UPGRADE_MAX_LEVEL", "This upgrade is already at maximum level."
    if not upgrade["level"] and used_slots >= plane["upgrade_slots"]:
        return "UPGRADE_SLOTS_FULL", "All upgrade slots are occupied."
    if any(resulting[key] < 0 for key in BONUSES) or resulting["wear_reduction_pct"] > 100:
        return "UPGRADE_UNAVAILABLE", "This upgrade would produce invalid aircraft statistics."
    if resulting["speed_kmh"] <= 0 or resulting["fuel_capacity"] < plane["fuel"]:
        return "UPGRADE_UNAVAILABLE", "This upgrade would produce invalid aircraft statistics."
    if plane["money"] < upgrade["cost"]:
        return "INSUFFICIENT_FUNDS", "Not enough credits for this upgrade."
    return None, None


def _quote(plane, rows, upgrade, used_slots):
    resulting = _effective(plane, [
        {**row, "level": row["level"] + 1} if row["id"] == upgrade["id"] else row
        for row in rows
    ])
    code, reason = _restriction(plane, upgrade, used_slots, resulting)
    return resulting, code, reason


def list_upgrades(cursor, game_id):
    plane, rows = _read_context(cursor, game_id)
    used_slots = sum(row["level"] > 0 for row in rows)
    current = {**plane, "wear_reduction_pct": sum(row["level"] * row["condition_loss_reduction_pct"]
                                                  for row in rows)}
    upgrades = []
    for row in rows:
        resulting, code, reason = _quote(plane, rows, row, used_slots)
        has_next = bool(row["active"] and row["level"] < row["max_level"])
        upgrades.append({
            "code": row["code"], "name": row["name"], "description": row["description"],
            "level": row["level"], "max_level": row["max_level"],
            "price": float(row["cost"]) if has_next else None,
            "balance_after": float(plane["money"] - row["cost"]) if has_next else None,
            "can_purchase": code is None, "restriction": code, "reason": reason,
            "stats": [
                {"label": label, "unit": unit, "current": float(current[key]),
                 "next": float(resulting[key]) if has_next else None}
                for key, (field, label, unit) in BONUSES.items() if row[field]
            ],
        })
    return {"plane_id": str(plane["id"]), "aircraft_name": plane["name"] or plane["model_name"],
            "balance": float(plane["money"]), "used_slots": used_slots, "upgrade_slots": plane["upgrade_slots"],
            "state_version": plane["state_version"], "upgrades": upgrades}


def buy_upgrade(cursor, game, params):
    code = params.get("upgrade_code")
    plane_id = params.get("plane_id")
    if (set(params) != {"upgrade_code", "plane_id"} or not isinstance(code, str)
            or not re.fullmatch(r"[a-z0-9_]{1,40}", code) or not isinstance(plane_id, str)
            or not re.fullmatch(r"[1-9][0-9]{0,19}", plane_id)):
        raise ActionError("INVALID_INPUT", "A valid aircraft and upgrade code are required.", 422)

    cursor.execute("SELECT id FROM plane WHERE game_id = %s FOR UPDATE", (game["id"],))
    owned = cursor.fetchone()
    if not owned or str(owned["id"]) != plane_id:
        raise ActionError("AIRCRAFT_UNAVAILABLE", "This aircraft does not belong to this game.", 404)
    plane, rows = _read_context(cursor, game["id"])
    upgrade = next((row for row in rows if row["code"] == code), None)
    if not upgrade:
        raise ActionError("UPGRADE_UNAVAILABLE", "Unknown or unavailable upgrade.", 404)

    resulting, restriction, reason = _quote(plane, rows, upgrade, sum(row["level"] > 0 for row in rows))
    if restriction:
        raise ActionError(restriction, reason)
    level = upgrade["level"] + 1
    cursor.execute("""
        INSERT INTO plane_upgrade_installed (plane_id, upgrade_id, level, installed_at_game_time)
        VALUES (%s, %s, %s, %s)
        ON DUPLICATE KEY UPDATE level = VALUES(level), installed_at_game_time = VALUES(installed_at_game_time)
    """, (plane["id"], upgrade["id"], level, game["game_time"]))
    cursor.execute("""
        UPDATE plane SET cargo_capacity = %s, fuel_capacity = %s, speed_kmh = %s, fuel_burn_per_km = %s
        WHERE id = %s
    """, (resulting["cargo_capacity"], resulting["fuel_capacity"], resulting["speed_kmh"],
          resulting["fuel_burn_per_km"], plane["id"]))
    cursor.execute("UPDATE game SET money = money - %s WHERE id = %s", (upgrade["cost"], game["id"]))
    return {"upgrade_code": code, "name": upgrade["name"], "level": level, "cost": float(upgrade["cost"])}
