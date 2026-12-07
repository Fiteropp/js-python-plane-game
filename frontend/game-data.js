"use strict";

const localKey = "plane-survival.menu.v1";
const recentKey = "plane-survival.recent-flight";
const read = key => JSON.parse(localStorage.getItem(key) || "null");

function lastFlight() {
  const recent = read(recentKey);
  if (recent?.flight) return recent;
  const previous = read(localKey)?.games?.[0];
  return previous ? { source: "local", flight: fromLocal(previous) } : null;
}

function fromLocal(state) {
  const plane = state.plane || {};
  const fuel = Number(plane.fuel ?? state.fuel ?? 0);
  const capacity = Number(plane.fuel_capacity ?? state.fuel_capacity ?? 200);
  return {
    id: state.game_id || state.id,
    name: state.name || "New flight",
    location: { ident: state.location_ident || state.location?.ident || "EFHK" },
    aircraft: { name: state.aircraft?.name || "Starter aircraft" },
    status: state.status || "active",
    money: Number(state.money ?? 0),
    reputation: Number(state.reputation ?? 0),
    fuel,
    fuel_capacity: capacity,
    aircraft_condition: Number(plane.condition_pct ?? state.aircraft_condition ?? 100),
    fuel_burn_per_km: Number(plane.fuel_burn_per_km ?? state.fuel_burn_per_km ?? 0.1),
    speed_kmh: Number(plane.speed_kmh ?? state.speed_kmh ?? 220),
    cargo_capacity: Number(plane.cargo_capacity ?? state.cargo_capacity ?? 0),
    game_time: Number(state.game_time ?? 0)
  };
}

function saveFlight(source, flight) {
  const saved = { source, flight };
  localStorage.setItem(recentKey, JSON.stringify(saved));
  return saved;
}

// Server-side gameplay commands are not available yet, so flights are played
// and stored on this device. fromLocal() normalizes either state shape.
const newId = () => globalThis.crypto?.randomUUID?.() ||
  "local-" + Date.now() + "-" + Math.random().toString(16).slice(2);

async function startFlight() {
  const localSaves = read(localKey) || { version: 1, games: [] };
  const game = {
    game_id: newId(),
    name: "New flight",
    location_ident: "EFHK",
    status: "active",
    money: 1000,
    reputation: 20,
    game_time: 0,
    aircraft: { name: "Starter aircraft" },
    plane: {
      fuel: 100,
      fuel_capacity: 200,
      condition_pct: 100,
      fuel_burn_per_km: 0.1,
      speed_kmh: 220,
      cargo_capacity: 4200
    }
  };
  localSaves.games.unshift(game);
  localStorage.setItem(localKey, JSON.stringify(localSaves));
  return saveFlight("local", fromLocal(game));
}

async function resumeFlight() {
  const saved = lastFlight();
  if (!saved) throw new Error("No saved flight on this device.");
  if (saved.source === "local") return saved;
  return saveFlight("local", fromLocal(saved.flight));
}
