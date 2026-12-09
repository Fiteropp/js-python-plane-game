"use strict";

const localKey = "plane-survival.menu.v1";
const recentKey = "plane-survival.recent-flight";
const accountKey = "plane-survival.account.v1";
const pendingGameKey = "plane-survival.pending-game";
const currentGameKey = "plane-survival.current-game.v1";
const read = key => JSON.parse(localStorage.getItem(key) || "null");
const newId = () => globalThis.crypto?.randomUUID?.() ||
  "local-" + Date.now() + "-" + Math.random().toString(16).slice(2);

// Incremented whenever the signed-in pilot changes. Async work started for one
// pilot must not apply its result after a sign-in, sign-out or switch.
let sessionEpoch = 0;

function beginSession() {
  sessionEpoch++;
  return sessionEpoch;
}

function sessionCurrent(epoch) {
  return epoch === sessionEpoch;
}

// Drops every trace of the current pilot/game: cached saves, in-memory flight
// state on the map, pending commands and selected delivery offers. `target`
// says which screen to return to once the UI is reset.
function resetSession(target = "start") {
  beginSession();
  localStorage.removeItem(recentKey);
  localStorage.removeItem(localKey);
  if (typeof saved !== "undefined") saved = null;
  if (typeof events !== "undefined") {
    events = [];
    if (typeof renderEvents === "function") renderEvents();
  }
  window.MapApp?.resetFlight?.();
  if (typeof resetFlightPlanning === "function") resetFlightPlanning();
  if (typeof resetJobsBoard === "function") resetJobsBoard();
  const game = document.getElementById("game");
  if (game) game.classList.remove("planning", "in-flight");
  for (const id of ["game-result", "menu", "flight-dialog", "airport-jobs", "history"]) {
    const dialog = document.getElementById(id);
    if (dialog?.open) dialog.close();
  }
  if (typeof pendingNewFlight !== "undefined") pendingNewFlight = false;
  return target;
}

/* ------------------------------------------------------------------ */
/* Pilot account                                                        */
/* ------------------------------------------------------------------ */

function readAccount() {
  const account = read(accountKey);
  return account?.username && account?.playerKey ? account : null;
}

function saveAccount(username, playerKey) {
  const account = { username, playerKey };
  localStorage.setItem(accountKey, JSON.stringify(account));
  return account;
}

function clearAccount() {
  localStorage.removeItem(accountKey);
}

function accountStorageKey(prefix) {
  return prefix + ":" + (readAccount()?.username || "");
}

function rememberCurrentGame(gameId) {
  const key = accountStorageKey(currentGameKey);
  if (gameId) localStorage.setItem(key, gameId);
  else localStorage.removeItem(key);
}

function currentGameId() {
  return localStorage.getItem(accountStorageKey(currentGameKey)) || null;
}

function authHeaders() {
  const account = readAccount();
  return account ? { Authorization: "Bearer " + account.playerKey } : {};
}

async function apiRequest(path, options = {}) {
  const headers = { ...(options.headers || {}), ...authHeaders() };
  const response = await fetch(path, { ...options, headers });
  let data = null;
  try {
    data = await response.json();
  } catch {
    // Some responses (204, HTML error pages) have no JSON body.
  }
  if (!response.ok) {
    const error = new Error(data?.error || data?.message || "Request failed (HTTP " + response.status + ").");
    error.status = response.status;
    error.code = data?.code;
    error.data = data;
    throw error;
  }
  return data;
}

async function checkUsername(username) {
  const query = new URLSearchParams({ username });
  return apiRequest("/api/account/check_username?" + query.toString());
}

async function registerUsername(username) {
  const data = await apiRequest("/api/account/register_username", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username })
  });
  saveAccount(data.username, data.plain_key);
  beginSession();
  return data;
}

async function verifyPlayerKey(playerKey, username = "") {
  const key = String(playerKey || "").trim();
  // When the caller knows the expected pilot, send it so the server can refuse
  // a key that belongs to a different account instead of silently accepting it.
  const expected = String(username || "").trim();
  const data = await apiRequest("/api/account/verify_key", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(expected ? { player_key: key, username: expected } : { player_key: key })
  });
  const previous = readAccount();
  if (expected && data.username !== expected) {
    throw new Error("This recovery key belongs to @" + data.username + ", not @" + expected + ".");
  }
  // A key must never be paired with a username that is not its own.
  if (previous && previous.playerKey === key && previous.username !== data.username) {
    throw new Error("This recovery key belongs to @" + data.username + ", not @" + previous.username + ".");
  }
  saveAccount(data.username, key);
  beginSession();
  return data;
}

/* ------------------------------------------------------------------ */
/* Game state                                                          */
/* ------------------------------------------------------------------ */

function fromLocal(state) {
  const plane = state.plane || {};
  const fuel = Number(plane.fuel ?? state.fuel ?? 0);
  const capacity = Number(plane.fuel_capacity ?? state.fuel_capacity ?? 200);
  return {
    id: state.game_id || state.id,
    name: state.name || "New flight",
    location: { ident: state.location_ident || state.location?.ident || "EFHK" },
    aircraft: {
      name: state.aircraft?.name || "Starter aircraft",
      manufacturer: state.aircraft?.manufacturer || null,
      model: state.aircraft?.model || null
    },
    aircraft_status: plane.status || state.aircraft_status || state.status || "active",
    status: state.status || "active",
    money: Number(state.money ?? 0),
    reputation: Number(state.reputation ?? 0),
    fuel,
    fuel_capacity: capacity,
    aircraft_condition: Number(plane.condition_pct ?? state.aircraft_condition ?? 100),
    fuel_burn_per_km: Number(plane.fuel_burn_per_km ?? state.fuel_burn_per_km ?? 0.1),
    speed_kmh: Number(plane.speed_kmh ?? state.speed_kmh ?? 220),
    cargo_capacity: Number(plane.cargo_capacity ?? state.cargo_capacity ?? 0),
    cargo_used: Number(plane.cargo_used ?? state.cargo_used ?? 0),
    upgrade_slots: Number(plane.upgrade_slots ?? state.upgrade_slots ?? 0),
    wear_reduction_pct: Number(plane.wear_reduction_pct ?? state.wear_reduction_pct ?? 0),
    upgrades: Array.isArray(plane.upgrades ?? state.upgrades) ? (plane.upgrades ?? state.upgrades) : [],
    total_flight_time: Number(plane.total_flight_time ?? state.total_flight_time ?? 0),
    total_distance_km: Number(plane.total_distance_km ?? state.total_distance_km ?? 0),
    last_maintenance_game_time: plane.last_maintenance_game_time ?? state.last_maintenance_game_time ?? null,
    last_maintenance_condition_pct: plane.last_maintenance_condition_pct ?? state.last_maintenance_condition_pct ?? null,
    maintenance_interval_game_time: Number(plane.maintenance_interval_game_time ?? state.maintenance_interval_game_time ?? 240),
    game_time: Number(state.game_time ?? 0),
    state_version: Number(state.state_version ?? 1),
    end_reason: state.end_reason || null
  };
}

function flightDeliveries(state) {
  return state?.active_deliveries ?? (state?.active_delivery ? [state.active_delivery] : []);
}

function fromServer(state) {
  if (!state?.id || !state.location_ident || !["active", "won", "lost"].includes(state.status) ||
      [state.money, state.reputation, state.game_time, state.state_version, state.plane?.fuel,
        state.plane?.fuel_capacity, state.plane?.condition_pct].some(value =>
        value == null || !Number.isFinite(Number(value)))) {
    throw new Error("Incomplete flight data from the server.");
  }
  const plane = state.plane || {};
  return {
    id: state.id,
    name: state.name || "New flight",
    location: {
      ident: state.location_ident || "EFHK",
      name: state.location_name || null
    },
    aircraft: {
      name: state.aircraft?.name || plane.name || "Starter aircraft",
      manufacturer: state.aircraft?.manufacturer || null,
      model: state.aircraft?.model || null
    },
    aircraft_status: plane.status || "active",
    status: state.status || "active",
    money: Number(state.money ?? 0),
    reputation: Number(state.reputation ?? 0),
    fuel: Number(plane.fuel ?? 0),
    fuel_capacity: Number(plane.fuel_capacity ?? 0),
    aircraft_condition: Number(plane.condition_pct ?? 0),
    fuel_burn_per_km: Number(plane.fuel_burn_per_km ?? 0.1),
    speed_kmh: Number(plane.speed_kmh ?? 220),
    cargo_capacity: Number(plane.cargo_capacity ?? 0),
    cargo_used: Number(plane.cargo_used ?? 0),
    upgrade_slots: Number(plane.upgrade_slots ?? 0),
    wear_reduction_pct: Number(plane.wear_reduction_pct ?? 0),
    upgrades: Array.isArray(plane.upgrades) ? plane.upgrades : [],
    total_flight_time: Number(plane.total_flight_time ?? 0),
    total_distance_km: Number(plane.total_distance_km ?? 0),
    last_maintenance_game_time: plane.last_maintenance_game_time ?? null,
    last_maintenance_condition_pct: plane.last_maintenance_condition_pct ?? null,
    maintenance_interval_game_time: Number(plane.maintenance_interval_game_time ?? 240),
    game_time: Number(state.game_time ?? 0),
    state_version: Number(state.state_version ?? 1),
    airport_access: state.airport_access || [],
    delivery_offer_count: Number(state.delivery_offer_count ?? 0),
    cargo: state.cargo || null,
    active_deliveries: flightDeliveries(state),
    market: state.market || null,
    end_reason: state.end_reason || null
  };
}

function lastLocalFlight() {
  const recent = read(recentKey);
  if (recent?.flight && recent.source !== "server") return recent;
  const previous = read(localKey)?.games?.[0];
  return previous ? { source: "local", flight: fromLocal(previous) } : null;
}

function lastFlight() {
  const recent = read(recentKey);
  // Server flights are only valid for the pilot that owns them, so they must
  // not leak into the start screen of another account as a "saved flight".
  if (recent?.flight && recent.source !== "server") return recent;
  return lastLocalFlight();
}

function saveFlight(source, flight) {
  const saved = { source, flight };
  localStorage.setItem(recentKey, JSON.stringify(saved));
  return saved;
}

function saveServerState(state) {
  const saved = saveFlight("server", fromServer(state));
  rememberCurrentGame(saved.flight.id);
  return saved;
}

// Fetch games for the signed-in pilot, asserting the server agrees on who is
// signed in and refusing results that arrive after the session changed.
async function listGames(epoch) {
  const account = readAccount();
  if (!account) throw new Error("Claim a username before starting a flight.");
  const query = new URLSearchParams({ username: account.username });
  const games = await apiRequest("/api/v1/games?" + query.toString());
  if (!sessionCurrent(epoch) || readAccount()?.playerKey !== account.playerKey) {
    throw new Error("SESSION_CHANGED");
  }
  if (!Array.isArray(games)) throw new Error("Invalid game list from the server.");
  return games;
}

async function startFlight() {
  const account = readAccount();
  if (!account) throw new Error("Claim a username before starting a flight.");
  const epoch = sessionEpoch;
  const pendingKey = pendingGameKey + ":" + account.username;
  const commandId = localStorage.getItem(pendingKey) || newId();
  localStorage.setItem(pendingKey, commandId);
  let state;
  try {
    state = await apiRequest("/api/v1/games", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": commandId },
      body: JSON.stringify({})
    });
    if (!state?.id) throw new Error("Incomplete flight data from the server.");
    // The create succeeded, so the idempotency key has done its job.
    localStorage.removeItem(pendingKey);
    if (!sessionCurrent(epoch) || readAccount()?.playerKey !== account.playerKey) {
      throw new Error("SESSION_CHANGED");
    }
    return saveServerState(state);
  } catch (error) {
    if (!state?.id && sessionCurrent(epoch)) {
      // The create may have been received without a response: keep the key so
      // the retry replays the same create instead of creating a second game.
      localStorage.setItem(pendingKey, commandId);
    }
    throw error;
  }
}

async function resumeFlight({ silent = false } = {}) {
  const account = readAccount();
  if (!account) {
    const local = lastLocalFlight();
    if (local) return local;
    throw new Error("Claim a username before starting a flight.");
  }
  const epoch = sessionEpoch;

  const games = await listGames(epoch);
  // Prefer the flight this pilot played last; updated_at can be bumped by
  // background settlement and would otherwise pick a different active game.
  const preferredId = currentGameId();
  const game =
    games.find(item => item.id === preferredId) ||
    games.find(item => item.status === "active") ||
    games[0];
  if (!game) {
    if (silent) return null;
    throw new Error("No saved flight for this pilot yet.");
  }
  const state = await apiRequest("/api/v1/games/" + encodeURIComponent(game.id));
  if (!sessionCurrent(epoch) || readAccount()?.playerKey !== account.playerKey) {
    throw new Error("SESSION_CHANGED");
  }
  if (state?.id !== game.id) {
    throw new Error("Unexpected flight data from the server.");
  }
  return saveServerState(state);
}

async function deleteFlight(gameId) {
  if (!gameId) return;
  await apiRequest("/api/v1/games/" + encodeURIComponent(gameId), { method: "DELETE" });
  if (currentGameId() === gameId) rememberCurrentGame(null);
}

async function sendCommand(flight, type, params = {}, expectedVersion, commandId) {
  if (!flight?.id) throw new Error("No active flight.");
  const body = {
    command_id: commandId || newId(),
    expected_version: Number(expectedVersion ?? flight.state_version) || 1,
    type,
    params
  };
  const data = await apiRequest(
    "/api/v1/games/" + encodeURIComponent(flight.id) + "/commands",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }
  );
  return {
    saved: saveServerState(data.state),
    state: data.state,
    result: data.result
  };
}
