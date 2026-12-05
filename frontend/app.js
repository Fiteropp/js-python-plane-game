"use strict";

const byId = id => document.getElementById(id);
function display(id, value) {
  byId(id).textContent = value;
}
const format = value => Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
const screenFocus = { home: "play", start: "back", game: "pause" };
let saved = null;
let pending = false;

function showScreen(name) {
  for (const id of Object.keys(screenFocus)) {
    byId(id).hidden = id !== name;
  }
  byId("bar").hidden = name === "game";
  byId("back").hidden = name !== "start";
  display("caption", name === "start" ? "Start Game" : "Plane Survival");
  byId(screenFocus[name]).focus();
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
    display("save-title", flight.name + " · " + flight.location.ident);
    display("save-detail", format(flight.reputation) + " reputation · $" + format(flight.money));
    display("model", flight.aircraft.name || "Starter aircraft");
    display("air-detail", format(flight.aircraft_condition) + "% condition");
  } else {
    display("save-title", "No saved flight");
    display("save-detail", "Start a new flight below.");
    display("model", "Starter aircraft");
    display("air-detail", "Assigned at departure");
  }
  byId("continue").disabled = !saved;
  showScreen("start");
}

function updatePanel(flight) {
  display("airport", flight.location.name || (flight.location.ident === "EFHK" ? "Helsinki Vantaa" : flight.location.ident));
  display("ident", flight.location.ident);
  display("fuel-tag", "Fuel " + format(flight.fuel) + " L");
  display("condition-tag", "Condition " + format(flight.aircraft_condition) + "%");
  display("fuel", format(flight.fuel) + " / " + format(flight.fuel_capacity) + " L");
  byId("tank").max = Number(flight.fuel_capacity);
  byId("tank").value = Number(flight.fuel);
  display("aircraft", flight.aircraft.name);
  display("condition", "Condition " + format(flight.aircraft_condition) + "%");
  display("player", flight.name);
  display("rep", format(flight.reputation) + " reputation");
  display("money", "Balance $" + format(flight.money));
}

async function openFlight(action) {
  if (pending) return;
  pending = true;
  for (const id of ["new", "continue", "back"]) byId(id).disabled = true;
  let eventText;
  try {
    if (action === "new") {
      display("message", "Starting flight…");
      saved = await startFlight();
      eventText = "Flight started";
    } else {
      display("message", "Loading flight…");
      saved = await resumeFlight();
      eventText = "Flight resumed";
    }
    updatePanel(saved.flight);
    loadRoutes();
    if (saved.source === "local") eventText += " · Local save";
    display("event", eventText);
    showScreen("game");
  } catch (error) {
    display("message", error.message);
  } finally {
    pending = false;
    byId("back").disabled = false;
    byId("new").disabled = false;
    byId("continue").disabled = !saved;
  }
}

byId("play").onclick = showStart;
byId("back").onclick = () => showScreen("home");
byId("new").onclick = () => openFlight("new");
byId("continue").onclick = () => openFlight("continue");
byId("pause").onclick = () => byId("menu").showModal();
byId("resume").onclick = () => byId("menu").close();
byId("main-menu").onclick = () => {
  byId("menu").close();
  showScreen("home");
};
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !byId("game").hidden && !byId("pause").disabled && !document.querySelector("dialog[open]")) {
    event.preventDefault();
    byId("menu").showModal();
  }
});

// Health check only - no UI pollution
async function checkHealth() {
  try {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    console.log('Backend:', data.status);
  } catch (err) {
    console.warn('Backend offline:', err.message);
  }
}

checkHealth();