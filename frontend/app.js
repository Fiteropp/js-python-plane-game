"use strict";

const byId = id => document.getElementById(id);
function display(id, value) {
  const element = byId(id);
  if (element) element.textContent = value;
}
const format = value => Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 });
const formatDetailed = value => Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
const round2 = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const GAME_TIME_SCALE = 1000;
const GAME_MS_PER_MINUTE = 60000 / GAME_TIME_SCALE;
const screenFocus = { home: "play", start: "back", game: "pause" };
let saved = null;
let pending = false;
let events = [];

function formatGameTime(minutes) {
  const total = Math.max(0, Math.floor(Number(minutes) || 0));
  const day = Math.floor(total / 1440) + 1;
  const hour = String(Math.floor((total % 1440) / 60)).padStart(2, "0");
  const minute = String(total % 60).padStart(2, "0");
  return "Day " + day + " · " + hour + ":" + minute;
}

function playerLevel(reputation) {
  return 1 + Math.floor(Math.max(0, Number(reputation) || 0) / 50);
}

function reputationScore(reputation) {
  return Math.round(Math.max(0, Math.min(100, Number(reputation) || 0)) * 10);
}

function shortAirportName(name) {
  return String(name || "").replace(/\s+Airport$/i, "");
}

function codeFor(ident) {
  return window.MapApp?.airportCode(ident) || ident;
}

function placeName(flight) {
  const name = flight.location?.name || "";
  if (name) {
    return name
      .replace(/\s+International\s+Airport$/i, "")
      .replace(/\s+Airport$/i, "")
      .replace(/\s+Air\s+Base$/i, "");
  }
  return flight.location?.ident || "—";
}

function showScreen(name) {
  for (const id of Object.keys(screenFocus)) byId(id).hidden = id !== name;
  byId("bar").hidden = name === "game";
  byId("back").hidden = name !== "start";
  display("caption", name === "start" ? "Start Game" : "Plane Survival");
  const target = byId(screenFocus[name]);
  if (target && !target.disabled) target.focus();
}

function showStart() {
  display("message", "");
  try {
    saved = lastFlight();
  } catch {
    saved = null;
    display("message", "Could not read the saved flight on this device.");
  }
  if (saved) {
    const flight = saved.flight;
    display("save-title", "Level " + playerLevel(flight.reputation) + " · " + placeName(flight));
    display("save-detail", format(reputationScore(flight.reputation)) + " / 1,000 reputation · $" + format(flight.money) +
      " · " + (flight.aircraft?.name || "Starter aircraft"));
    display("model", flight.aircraft?.name || "Starter aircraft");
    const cargo = Number(flight.cargo_capacity) || 0;
    display("air-detail", cargo > 0
      ? format(cargo) + " kg capacity · " + format(flight.aircraft_condition) + "% condition"
      : format(flight.aircraft_condition) + "% condition · " + format(flight.fuel_capacity) + " L tank");
  } else {
    display("save-title", "No saved flight");
    display("save-detail", "Start a new flight below.");
    display("model", "Starter aircraft");
    display("air-detail", "Assigned at departure");
  }
  byId("continue").disabled = !saved;
  byId("new").classList.toggle("secondary", Boolean(saved));
  showScreen("start");
}

function renderEvents() {
  const list = byId("event-log");
  if (!list) return;
  list.replaceChildren();
  if (!events.length) {
    const empty = document.createElement("li");
    empty.className = "event-empty";
    empty.textContent = "No events yet";
    list.append(empty);
    return;
  }
  for (const event of events) {
    const row = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = event.text;
    row.append(label);
    if (event.amount) {
      const amount = document.createElement("span");
      amount.className = "event-amount" + (event.tone ? " " + event.tone : "");
      amount.textContent = event.amount;
      row.append(amount);
    }
    list.append(row);
  }
}

function addEvent(text, amount = "", tone = "") {
  events.push({ text, amount, tone });
  if (events.length > 3) events.shift();
  renderEvents();
}

function updatePanel(flight) {
  if (!flight) return;
  const ident = flight.location?.ident || "—";
  const airport = window.MapApp?.getAirport(ident);
  const name = shortAirportName(airport?.name || flight.location?.name || ident);
  const meta = window.MapApp?.airportMeta(ident) || ident;
  const fuel = Number(flight.fuel) || 0;
  const capacity = Number(flight.fuel_capacity) || 0;
  const condition = Number(flight.aircraft_condition) || 0;
  const reputation = Math.max(0, Math.min(100, Number(flight.reputation) || 0));
  const money = Number(flight.money) || 0;
  const burn = Number(flight.fuel_burn_per_km) > 0
    ? Number(flight.fuel_burn_per_km)
    : (condition < 50 ? 0.125 : 0.1);

  display("current-airport-name", name);
  display("current-airport-meta", meta);
  display("airport-fuel-pill", "Fuel " + format(fuel) + " L");
  display("airport-condition-pill", "Condition " + format(condition) + "%");
  byId("airport-condition-pill").className = "pill " + (
    condition >= 70 ? "pill-green" : condition >= 40 ? "pill-orange" : "pill-red"
  );

  display("fuel-value", format(fuel) + " / " + format(capacity) + " L");
  byId("fuel-fill").style.width = (capacity > 0 ? Math.min(100, fuel / capacity * 100) : 0) + "%";
  display("fuel-range", "Range " + format(Math.round(fuel / burn)) + " km");
  display("fuel-burn", "Consumption " + format(burn * 100) + " L / 100 km");

  display("plane-condition", "Condition " + format(condition) + "%");
  byId("durability-fill").style.width = Math.max(0, Math.min(100, condition)) + "%";

  display("player-level", "Level " + playerLevel(reputation));
  display("player-reputation", format(reputationScore(reputation)) + " / 1,000 reputation");
  byId("reputation-fill").style.width = reputation + "%";
  display("player-balance", "$" + format(money));

  display("game-time-display", formatGameTime(flight.game_time));
  display("game-speed-display", "×" + GAME_TIME_SCALE);
}

function showInfo(title, text) {
  display("service-title", title);
  display("service-info", text);
  const dialog = byId("airport-service");
  if (!dialog.open) dialog.showModal();
}

function openService(kind) {
  if (!saved) return;
  const flight = saved.flight;
  showInfo(kind + " · " + codeFor(flight.location.ident), "No delivery jobs are available at this airport yet.");
}

async function openFlight(action) {
  if (pending) return;
  pending = true;
  for (const id of ["new", "continue", "back"]) byId(id).disabled = true;
  try {
    if (action === "new") {
      display("message", "Starting flight…");
      saved = await startFlight();
    } else {
      display("message", "Loading flight…");
      saved = await resumeFlight();
    }
    events = [];
    updatePanel(saved.flight);
    showScreen("game");
    addEvent(action === "new" ? "Flight started" : "Flight resumed");
    if (window.MapApp) await MapApp.show(saved.flight);
    if (typeof loadRoutes === "function") await loadRoutes();
  } catch (error) {
    display("message", error.message);
    showScreen("start");
  } finally {
    pending = false;
    byId("back").disabled = false;
    byId("new").disabled = false;
    byId("continue").disabled = !saved;
  }
}

function refuel() {
  if (!saved) return;
  const flight = saved.flight;
  if (saved.source !== "local") {
    showInfo("Refuel · " + codeFor(flight.location.ident), "Fuel trading is not available in this build.");
    return;
  }
  const capacity = Number(flight.fuel_capacity) || 0;
  const fuel = Number(flight.fuel) || 0;
  const missing = round2(capacity - fuel);
  if (missing <= 0.01) {
    showInfo("Refuel · " + codeFor(flight.location.ident), "The tank is already full.");
    return;
  }
  const price = 2;
  const litres = Math.min(missing, Math.floor(Number(flight.money) / price * 100) / 100);
  if (litres <= 0) {
    showInfo("Refuel · " + codeFor(flight.location.ident), "Not enough credits to buy fuel.");
    return;
  }
  const cost = round2(litres * price);
  const next = { ...flight, fuel: round2(fuel + litres), money: round2(Number(flight.money) - cost) };
  saved = saveFlight("local", next);
  updatePanel(next);
  window.MapApp?.setFlight(next);
  window.MapApp?.closePopup();
  addEvent("Refueled at " + codeFor(next.location.ident), "−$" + format(cost));
  if (typeof loadRoutes === "function") loadRoutes();
}

function service() {
  if (!saved) return;
  const flight = saved.flight;
  if (saved.source !== "local") {
    showInfo("Service · " + codeFor(flight.location.ident), "Aircraft service is not available in this build.");
    return;
  }
  const condition = Number(flight.aircraft_condition) || 0;
  const missing = Math.max(0, 100 - condition);
  if (missing <= 0.01) {
    showInfo("Service · " + codeFor(flight.location.ident), "The aircraft is already in perfect condition.");
    return;
  }
  const rate = 20;
  const points = Math.min(missing, Math.floor(Number(flight.money) / rate * 100) / 100);
  if (points <= 0) {
    showInfo("Service · " + codeFor(flight.location.ident), "Not enough credits for a repair.");
    return;
  }
  const cost = round2(points * rate);
  const next = {
    ...flight,
    aircraft_condition: round2(condition + points),
    money: round2(Number(flight.money) - cost)
  };
  saved = saveFlight("local", next);
  updatePanel(next);
  window.MapApp?.setFlight(next);
  window.MapApp?.closePopup();
  addEvent("Serviced at " + codeFor(next.location.ident), "−$" + format(cost));
  if (typeof loadRoutes === "function") loadRoutes();
}

function showAircraftStats() {
  if (!saved) return;
  const flight = saved.flight;
  const condition = Number(flight.aircraft_condition) || 0;
  const burn = Number(flight.fuel_burn_per_km) || 0.1;
  showInfo(
    "Aircraft · " + (flight.aircraft?.name || "Starter aircraft"),
    "Condition: " + format(condition) + "%\n" +
    "Fuel: " + format(flight.fuel) + " / " + format(flight.fuel_capacity) + " L\n" +
    "Speed: " + format(flight.speed_kmh || 220) + " km/h\n" +
    "Consumption: " + format(burn * 100) + " L / 100 km"
  );
}

function showInventory() {
  if (!saved) return;
  const capacity = Number(saved.flight.cargo_capacity) || 0;
  showInfo("Inventory · " + codeFor(saved.flight.location.ident), "Cargo capacity: " + format(capacity) + " kg\nNo cargo loaded.");
}

byId("play").onclick = showStart;
byId("back").onclick = () => showScreen("home");
byId("new").onclick = () => openFlight("new");
byId("continue").onclick = () => openFlight("continue");
byId("start-over").onclick = () => {
  if (!window.confirm("Delete the saved flight and start over?")) return;
  localStorage.removeItem(recentKey);
  localStorage.removeItem(localKey);
  saved = null;
  showStart();
};
byId("pause").onclick = () => byId("menu").showModal();
byId("resume").onclick = () => byId("menu").close();
byId("main-menu").onclick = () => {
  byId("menu").close();
  showScreen("home");
};
byId("view-jobs").onclick = () => {
  if (typeof openFlightDialog === "function") openFlightDialog();
  else openService("Jobs");
};
byId("refuel").onclick = refuel;
byId("service").onclick = service;
byId("view-stats").onclick = showAircraftStats;
byId("open-inventory").onclick = showInventory;
for (const button of document.querySelectorAll("[data-close]")) {
  button.onclick = () => byId(button.dataset.close)?.close();
}
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !byId("game").hidden && !byId("pause").disabled &&
      !document.querySelector("dialog[open]")) {
    event.preventDefault();
    byId("menu").showModal();
  }
});

renderEvents();

// Health check only - no UI pollution
async function checkHealth() {
  try {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    console.log("Backend:", data.status);
  } catch (err) {
    console.warn("Backend offline:", err.message);
  }
}

checkHealth();
