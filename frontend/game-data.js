"use strict";

const localKey = "plane-survival.menu.v1";
const recentKey = "plane-survival.recent-flight";
const read = key => JSON.parse(localStorage.getItem(key) || "null");

function lastFlight() {
  const recent = read(recentKey);
  if (recent) return recent;
  const previous = read(localKey)?.games?.[0];
  return previous ? { source: "local", flight: fromLocal(previous) } : null;
}

function fromLocal(state) {
  return {
    id: state.game_id, name: state.name, location: { ident: state.location_ident },
    aircraft: { name: "Starter aircraft" }, status: state.status,
    money: state.money, reputation: state.reputation, fuel: state.plane.fuel,
    fuel_capacity: state.plane.fuel_capacity, aircraft_condition: state.plane.condition_pct
  };
}

async function requestFlight(path, method) {
  const response = await fetch(path, { method, headers: { Accept: "application/json" } });
  if (!response.ok) {
    const error = new Error("Game server returned HTTP " + response.status + ".");
    error.status = response.status;
    throw error;
  }
  const flight = await response.json();
  if (!flight.id || !flight.location?.ident || !flight.aircraft ||
      [flight.money, flight.reputation, flight.fuel, flight.fuel_capacity, flight.aircraft_condition]
        .some(value => value == null || !Number.isFinite(Number(value)))) {
    throw new Error("Incomplete flight data from the server.");
  }
  return flight;
}

function saveFlight(source, flight) {
  const saved = { source, flight };
  localStorage.setItem(recentKey, JSON.stringify(saved));
  return saved;
}

async function startFlight() {
  if (location.protocol !== "file:") {
    try {
      return saveFlight("server", await requestFlight("/api/v1/games", "POST"));
    } catch (error) {
      if (![404, 405, 501].includes(error.status)) throw error;
    }
  }
  const localSaves = read(localKey) || { version: 1, games: [] };
  const game = {
    game_id: crypto.randomUUID(), name: "New flight", location_ident: "EFHK",
    status: "active", money: 1000, reputation: 20,
    plane: { fuel: 100, fuel_capacity: 200, condition_pct: 100 }
  };
  localSaves.games.unshift(game);
  localStorage.setItem(localKey, JSON.stringify(localSaves));
  return saveFlight("local", fromLocal(game));
}

async function resumeFlight() {
  const saved = lastFlight();
  if (!saved) throw new Error("No saved flight on this device.");
  if (saved.source === "local") return saved;
  return saveFlight("server", await requestFlight("/api/v1/games/" + encodeURIComponent(saved.flight.id), "GET"));
}
