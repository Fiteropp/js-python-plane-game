
"use strict";

const byId = id => document.getElementById(id);

function display(id, value) {
  const element = byId(id);
  if (element) element.textContent = value;
}

const format = value =>
  Number(value).toLocaleString("en-US", { maximumFractionDigits: 0 });

const formatDetailed = value =>
  Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });

const round2 = value =>
  Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const formatCurrency = value =>
  Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const GAME_TIME_SCALE = 1000;
const GAME_MS_PER_MINUTE = 60000 / GAME_TIME_SCALE;

const screenFocus = {
  home: "play",
  start: "back",
  claim: "username",
  settings: "regenerate-key",
  pilot: "back",
  game: "pause"
};

const screenLabels = {
  home: "Plane Survival",
  start: "Start Game",
  claim: "Claim Username",
  settings: "Settings",
  pilot: "Pilot Profile",
  game: "Plane Survival"
};

let saved = null;
let pending = false;
let events = [];
let pendingNewFlight = false;
let usernameCheckTimer = null;
let tradeType = "buy";

 
// GAME HELPERS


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
  return Math.round(
    Math.max(0, Math.min(100, Number(reputation) || 0)) * 10
  );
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

 
// SCREEN MANAGEMENT
 

function showScreen(name) {
  for (const id of ["home", "start", "claim", "settings", "pilot", "game"]) {
    const section = byId(id);
    if (section) section.hidden = id !== name;
  }

  const bar = byId("bar");
  if (bar) bar.hidden = name === "game";

  const back = byId("back");
  if (back) back.hidden = name === "home" || name === "game";

  display("caption", screenLabels[name] || "Plane Survival");

  const target = byId(screenFocus[name]);
  if (target && !target.disabled) target.focus();
}

function renderPilot() {
  const account = readAccount();

  display("pilot-name", account ? "@" + account.username : "Not signed in");

  display(
    "pilot-detail",
    account
      ? "Progress is saved to this pilot and syncs with the recovery key."
      : "Claim a username to save progress in the database."
  );

  display("settings-pilot-name", account ? "@" + account.username : "Not signed in");
  display(
    "settings-pilot-detail",
    account
      ? "Signed in. Manage your recovery key and preferences below."
      : "Claim a username from the start screen to save progress."
  );

  const claimButton = byId("open-claim");
  if (claimButton) claimButton.hidden = Boolean(account);

  const pilotButton = byId("open-pilot");
  if (pilotButton) pilotButton.hidden = !account;

  const settingsPilot = byId("settings-pilot-open");
  if (settingsPilot) settingsPilot.disabled = !account;

  const signOut = byId("sign-out");
  if (signOut) signOut.hidden = !account;
}

async function showStart() {
  display("message", "");
  renderPilot();

  try {
    saved = readAccount()
      ? await resumeFlight({ silent: true })
      : lastFlight();
  } catch (error) {
    saved = lastFlight();
    display("message", error.message);
  }

  if (saved) {
    const flight = saved.flight;

    display(
      "save-title",
      "Level " + playerLevel(flight.reputation) + " · " + placeName(flight)
    );

    display(
      "save-detail",
      format(reputationScore(flight.reputation)) +
        " / 1,000 reputation · $" +
        format(flight.money) +
        " · " +
        (flight.aircraft?.name || "Starter aircraft")
    );

    display("model", flight.aircraft?.name || "Starter aircraft");

    const cargo = Number(flight.cargo_capacity) || 0;

    display(
      "air-detail",
      cargo > 0
        ? format(cargo) +
            " kg capacity · " +
            format(flight.aircraft_condition) +
            "% condition"
        : format(flight.aircraft_condition) +
            "% condition · " +
            format(flight.fuel_capacity) +
            " L tank"
    );
  } else {
    display("save-title", "No saved flight");

    display(
      "save-detail",
      readAccount()
        ? "Start a new flight below. Progress will be saved to the database."
        : "Claim a username and start a new flight below."
    );

    display("model", "Starter aircraft");
    display("air-detail", "Assigned at departure");
  }

  const continueButton = byId("continue");
  if (continueButton) continueButton.disabled = !saved;

  const newButton = byId("new");
  if (newButton) newButton.classList.toggle("secondary", Boolean(saved));

  showScreen("start");
}

function showClaim() {
  display("claim-message", "");
  display("username-status", "");

  byId("username").value = "";
  byId("recovery-key").value = "";

  byId("claim-username").disabled = false;
  byId("load-progress").disabled = false;

  showScreen("claim");
  byId("username").focus();
}

 
// EVENT LOG
 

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
    label.title = event.text;
    row.append(label);

    if (event.amount) {
      const amount = document.createElement("span");
      amount.className =
        "event-amount" + (event.tone ? " " + event.tone : "");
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

function deliveryEventText(event, destination = event.destination) {
  const count = event.count || 1;
  const deliveries = count === 1 ? "Delivery" : count + " deliveries";
  const reputation = (event.reputation_delta > 0 ? "+" : "") + event.reputation_delta + " reputation";
  if (event.type === "delivery_overdue") return deliveries + " overdue · " + destination + " · " + reputation;
  const slots = event.cargo_slots_released + (event.cargo_slots_released === 1 ? " slot released" : " slots released");
  if (event.type === "delivery_failed") return deliveries + " failed · " + destination + " · " + slots;
  const outcome = event.outcome === "late" ? " completed late" : " completed";
  return deliveries + outcome + " · " + destination + " · " + reputation + " · " + slots;
}

function showDeliveryEvents(deliveryEvents = []) {
  const groups = new Map();
  for (const event of deliveryEvents) {
    const key = event.type + ":" + (event.outcome || "");
    if (!groups.has(key)) {
      groups.set(key, { ...event, count: 0, destinations: new Set(), paid_money: 0,
        reputation_delta: 0, cargo_slots_released: 0 });
    }
    const group = groups.get(key);
    group.count++;
    group.destinations.add(event.destination);
    group.paid_money += event.paid_money || 0;
    group.reputation_delta += event.reputation_delta;
    group.cargo_slots_released += event.cargo_slots_released || 0;
  }
  for (const event of groups.values()) {
    const payment = event.type === "delivery_completed" ? "+$" + formatDetailed(event.paid_money) : "";
    addEvent(deliveryEventText(event, [...event.destinations].join(", ")), payment, "positive");
  }
}

 
// GAME PANEL
 

function updatePanel(flight) {
  if (!flight) return;
  byId("open-log").hidden = saved?.source !== "server";

  const ident = flight.location?.ident || "—";
  const airport = window.MapApp?.getAirport(ident);
  const name = shortAirportName(airport?.name || flight.location?.name || ident);
  const meta = window.MapApp?.airportMeta(ident) || ident;

  const fuel = Number(flight.fuel) || 0;
  const capacity = Number(flight.fuel_capacity) || 0;
  const condition = Number(flight.aircraft_condition) || 0;
  const reputation = Math.max(
    0,
    Math.min(100, Number(flight.reputation) || 0)
  );
  const money = Number(flight.money) || 0;

  const burn =
    Number(flight.fuel_burn_per_km) > 0
      ? Number(flight.fuel_burn_per_km)
      : condition < 50
        ? 0.125
        : 0.1;

  display("current-airport-name", name);
  display("current-airport-meta", meta);
  display("airport-fuel-pill", "Fuel " + format(fuel) + " L");
  display("airport-condition-pill", "Condition " + format(condition) + "%");

  const conditionPill = byId("airport-condition-pill");
  if (conditionPill) {
    conditionPill.className =
      "pill " +
      (condition >= 70
        ? "pill-green"
        : condition >= 40
          ? "pill-orange"
          : "pill-red");
  }

  display("fuel-value", format(fuel) + " / " + format(capacity) + " L");

  const fuelFill = byId("fuel-fill");
  if (fuelFill) {
    fuelFill.style.width =
      (capacity > 0 ? Math.min(100, (fuel / capacity) * 100) : 0) + "%";
  }

  display("fuel-range", "Range " + format(Math.round(fuel / burn)) + " km");
  display("fuel-burn", "Consumption " + format(burn * 100) + " L / 100 km");

  display("plane-condition", "Condition " + format(condition) + "%");

  const durabilityFill = byId("durability-fill");
  if (durabilityFill) {
    durabilityFill.style.width =
      Math.max(0, Math.min(100, condition)) + "%";
  }

  display("player-level", "Level " + playerLevel(reputation));
  display(
    "player-reputation",
    format(reputationScore(reputation)) + " / 1,000 reputation"
  );

  const reputationFill = byId("reputation-fill");
  if (reputationFill) reputationFill.style.width = reputation + "%";

  display("player-balance", "$" + format(money));

  display("game-time-display", formatGameTime(flight.game_time));
  display("game-speed-display", "×" + GAME_TIME_SCALE);

  const deliveries = flightDeliveries(flight);
  const featured = deliveries[0];
  display("active-delivery", featured ? deliverySummary(featured, flight.game_time) : "No active deliveries.");
  display("delivery-count", format(deliveries.length));
  byId("delivery-count").hidden = !featured;
  byId("show-delivery-destination").hidden = !featured;
  byId("view-active-deliveries").hidden = deliveries.length < 2;
  if (byId("active-deliveries-dialog").open) renderDeliveries(flight);

  document.dispatchEvent(
    new CustomEvent("game-state", { detail: flight })
  );

  if (
    flight.status === "won" ||
    flight.status === "lost"
  ) {
    showGameResult(flight);
  }
}

 
// AIRPORT SERVICES
 

function showInfo(title, text) {
  display("service-title", title);
  display("service-info", text);

  const dialog = byId("airport-service");

  if (dialog && !dialog.open) {
    dialog.showModal();
  }
}

async function refuel() {
  if (!saved) return;

  const flight = saved.flight;

  if (saved.source !== "local") {
    try {
      const { saved: next, result } = await sendCommand(
        flight,
        "refuel",
        { litres: "full" }
      );

      saved = next;

      updatePanel(next.flight);
      window.MapApp?.setFlight(next.flight);
      window.MapApp?.closePopup();

      addEvent(
        "Refueled at " + codeFor(next.flight.location.ident),
        "−$" + format(result.total_price)
      );

      if (typeof loadRoutes === "function") loadRoutes();
    } catch (error) {
      showInfo(
        "Refuel · " + codeFor(flight.location.ident),
        error.message
      );
    }

    return;
  }

  const capacity = Number(flight.fuel_capacity) || 0;
  const fuel = Number(flight.fuel) || 0;
  const missing = round2(capacity - fuel);

  if (missing <= 0.01) {
    showInfo(
      "Refuel · " + codeFor(flight.location.ident),
      "The tank is already full."
    );
    return;
  }

  const price = 2;

  const litres = Math.min(
    missing,
    Math.floor((Number(flight.money) / price) * 100) / 100
  );

  if (litres <= 0) {
    showInfo(
      "Refuel · " + codeFor(flight.location.ident),
      "Not enough credits to buy fuel."
    );
    return;
  }

  const cost = round2(litres * price);

  const next = {
    ...flight,
    fuel: round2(fuel + litres),
    money: round2(Number(flight.money) - cost)
  };

  saved = saveFlight("local", next);

  updatePanel(next);
  window.MapApp?.setFlight(next);
  window.MapApp?.closePopup();

  addEvent(
    "Refueled at " + codeFor(next.location.ident),
    "−$" + format(cost)
  );

  if (typeof loadRoutes === "function") loadRoutes();
}

async function legacyServiceImmediate() {
  if (!saved) return;

  const flight = saved.flight;

  if (saved.source !== "local") {
    try {
      const { saved: next, result } = await sendCommand(
        flight,
        "service",
        { points: "full" }
      );

      saved = next;

      updatePanel(next.flight);
      window.MapApp?.setFlight(next.flight);
      window.MapApp?.closePopup();

      addEvent(
        "Serviced at " + codeFor(next.flight.location.ident),
        "−$" + format(result.cost)
      );
      showDeliveryEvents(result.delivery_events);

      if (typeof loadRoutes === "function") loadRoutes();
    } catch (error) {
      showInfo(
        "Service · " + codeFor(flight.location.ident),
        error.message
      );
    }

    return;
  }

  const condition = Number(flight.aircraft_condition) || 0;
  const missing = Math.max(0, 100 - condition);

  if (missing <= 0.01) {
    showInfo(
      "Service · " + codeFor(flight.location.ident),
      "The aircraft is already in perfect condition."
    );
    return;
  }

  const rate = 20;

  const points = Math.min(
    missing,
    Math.floor((Number(flight.money) / rate) * 100) / 100
  );

  if (points <= 0) {
    showInfo(
      "Service · " + codeFor(flight.location.ident),
      "Not enough credits for a repair."
    );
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

  addEvent(
    "Serviced at " + codeFor(next.location.ident),
    "−$" + format(cost)
  );

  if (typeof loadRoutes === "function") loadRoutes();
}

function calculateService() {
  if (!saved?.flight) return { error: "No active flight." };
  const flight = saved.flight;
  const condition = Number(flight.aircraft_condition) || 0;
  const missing = Math.max(0, 100 - condition);
  const selected = Number(byId("service-level")?.value ?? 1);
  const levels = ["inspection", "standard", "full_overhaul"];
  const descriptions = [
    "Routine inspection · no condition change",
    "Recommended service package · +2 condition",
    "Complete overhaul · restores condition to 100%"
  ];
  const packageName = levels[selected] || "standard";
  const points = packageName === "inspection" ? 0
    : packageName === "standard" ? Math.min(2, missing)
      : missing;
  const cost = packageName === "inspection" ? 120
    : packageName === "standard" ? round2(420 * (points / 2))
      : round2(points * 210);
  const money = Number(flight.money) || 0;
  let error = "";
  if (packageName !== "inspection" && missing <= 0.001) error = "The aircraft is already in perfect condition.";
  else if (cost > money) error = "Not enough credits for this repair.";
  return { condition, missing, points, packageName, selected, descriptions, cost, money, error };
}

function updateServicePreview() {
  const repair = calculateService();
  display("service-condition", Number.isFinite(repair.condition) ? formatDetailed(repair.condition) : "—");
  display("service-condition-fill", "");
  const fill = byId("service-condition-fill");
  if (fill) fill.style.width = Number.isFinite(repair.condition) ? Math.min(100, repair.condition) + "%" : "0%";
  const status = byId("service-status");
  if (status) {
    status.textContent = repair.condition >= 90 ? "Good" : repair.condition >= 60 ? "Fair" : "Poor";
    status.classList.toggle("is-fair", repair.condition < 90 && repair.condition >= 60);
    status.classList.toggle("is-poor", repair.condition < 60);
  }
  const names = ["Inspection", "Standard", "Full overhaul"];
  document.querySelectorAll(".service-level-labels [data-level]").forEach(label => {
    const active = Number(label.dataset.level) === repair.selected;
    label.classList.toggle("is-selected", active);
    label.setAttribute("aria-pressed", String(active));
  });
  display("service-level-name", names[repair.selected] || "Standard");
  display("service-level-description", repair.descriptions[repair.selected] || repair.descriptions[1]);
  display("service-cost", Number.isFinite(repair.cost) ? "$" + formatCurrency(repair.cost) : "—");
  display("service-projected-condition", Number.isFinite(repair.condition) ? formatDetailed(Math.min(100, repair.condition + repair.points)) + "%" : "—");
  display("service-next", repair.packageName === "full_overhaul" ? "+80h" : "+40h");
  display("confirm-service", "Book " + (names[repair.selected] || "Standard") + " Service · $" + formatCurrency(repair.cost));
  const error = byId("service-error");
  if (error) {
    error.textContent = repair.error || "";
    error.hidden = !repair.error;
  }
  const confirm = byId("confirm-service");
  if (confirm) confirm.disabled = Boolean(repair.error);
}

function openServiceDialog() {
  if (!saved?.flight) return;
  const dialog = byId("service-dialog");
  if (!dialog) return;
  const level = byId("service-level");
  if (level) level.value = "1";
  display("service-dialog-title", "Service Aircraft");
  updateServicePreview();
  if (!dialog.open) dialog.showModal();
}

async function confirmService() {
  if (!saved?.flight) return;
  const repair = calculateService();
  if (repair.error) {
    updateServicePreview();
    return;
  }
  const confirm = byId("confirm-service");
  if (confirm) confirm.disabled = true;
  try {
    let next;
    let cost = repair.cost;
    if (saved.source === "local") {
      const flight = {
        ...saved.flight,
        aircraft_condition: round2(repair.condition + repair.points),
        money: round2(repair.money - repair.cost),
        last_maintenance_game_time: saved.flight.game_time,
        last_maintenance_condition_pct: round2(repair.condition + repair.points)
      };
      next = saveFlight("local", flight);
    } else {
      const result = await sendCommand(saved.flight, "service", { package: repair.packageName });
      next = result.saved;
      cost = result.result.cost;
    }
    saved = next;
    updatePanel(next.flight);
    window.MapApp?.setFlight(next.flight);
    window.MapApp?.closePopup();
    addEvent("Serviced at " + codeFor(next.flight.location.ident), "−$" + formatDetailed(cost));
    byId("service-dialog")?.close();
    if (typeof loadRoutes === "function") loadRoutes();
  } catch (error) {
    const errorElement = byId("service-error");
    if (errorElement) {
      errorElement.textContent = error.message || "Service transaction failed.";
      errorElement.hidden = false;
    }
  } finally {
    if (byId("service-dialog")?.open) updateServicePreview();
  }
}

async function service() {
  openServiceDialog();
}

function showAircraftStatsLegacy() {
  if (!saved) return;

  const flight = saved.flight;
  const condition = Number(flight.aircraft_condition) || 0;
  const burn = Number(flight.fuel_burn_per_km) || 0.1;

  showInfo(
    "Aircraft · " + (flight.aircraft?.name || "Starter aircraft"),
    "Condition: " + format(condition) + "%\n" +
      "Fuel: " +
      format(flight.fuel) +
      " / " +
      format(flight.fuel_capacity) +
      " L\n" +
      "Speed: " +
      format(flight.speed_kmh || 220) +
      " km/h\n" +
      "Consumption: " +
      format(burn * 100) +
      " L / 100 km"
  );
}

function deliveryAirportLabel(name, ident) {
  return name && name !== ident ? name + " (" + ident + ")" : ident;
}

function deliverySummary(delivery, gameTime) {
  const origin = deliveryAirportLabel(delivery.origin_name, delivery.origin);
  const destination = deliveryAirportLabel(delivery.destination_name, delivery.destination);
  let summary = origin + " → " + destination + " · Payment $" +
    formatDetailed(delivery.payable_money ?? delivery.reward_money);
  if (delivery.deadline_game_time != null) {
    const remaining = delivery.deadline_game_time - gameTime;
    summary += remaining < 0 ? " · Overdue by " + Math.abs(remaining) + " min" : " · " + remaining + " min remaining";
    if (delivery.penalty_applied) summary += " · Penalty applied";
  }
  return summary;
}

function renderDeliveries(flight) {
  const dialog = byId("active-deliveries-dialog");
  byId("active-deliveries-list").replaceChildren(...flightDeliveries(flight).map(delivery => {
    const row = document.createElement("li");
    const summary = document.createElement("p");
    summary.textContent = "#" + delivery.id + " · " + deliverySummary(delivery, flight.game_time);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-sm";
    button.textContent = "Show destination";
    button.addEventListener("click", () => {
      dialog.close();
      window.MapApp?.showDeliveryDestination(delivery.destination);
    });
    row.append(summary, button);
    return row;
  }));
}
function showAircraftStats() {
  if (!saved?.flight) return;
  const flight = saved.flight;
  const upgrades = Array.isArray(flight.upgrades) ? flight.upgrades : [];
  const condition = Number(flight.aircraft_condition) || 0;
  const fuel = Number(flight.fuel) || 0;
  const fuelCapacity = Number(flight.fuel_capacity) || 0;
  const speed = Number(flight.speed_kmh) || 0;
  const burn = Number(flight.fuel_burn_per_km) || 0;
  const cargoCapacity = Number(flight.cargo_capacity) || 0;
  const cargoUsed = Number(flight.cargo_used) || 0;
  const range = burn > 0 ? fuel / burn : 0;
  const gameTime = Number(flight.game_time) || 0;
  const interval = Number(flight.maintenance_interval_game_time) || 240;
  const lastService = flight.last_maintenance_game_time == null ? null : Number(flight.last_maintenance_game_time);
  const serviceRemaining = (lastService ?? 0) + interval - gameTime;
  const duration = minutes => {
    const total = Math.max(0, Math.floor(Number(minutes) || 0));
    const days = Math.floor(total / 1440);
    const hours = Math.floor(total % 1440 / 60);
    const mins = total % 60;
    return [days ? days + "d" : "", hours ? hours + "h" : "", mins + "m"].filter(Boolean).join(" ");
  };
  const displayId = (id, value) => display(id, value);

  displayId("aircraft-name", flight.aircraft?.name || "Starter aircraft");
  const model = flight.aircraft?.model;
  displayId("aircraft-subtitle", [flight.aircraft?.manufacturer, model ? "Model " + model : "Aircraft configuration"].filter(Boolean).join(" · "));
  const status = String(flight.aircraft_status || "active");
  displayId("aircraft-status", status.charAt(0).toUpperCase() + status.slice(1));
  byId("aircraft-status")?.classList.toggle("is-inactive", status !== "active");
  displayId("aircraft-model-code", "");
  displayId("aircraft-condition-chip", "Condition " + format(condition) + "%");
  displayId("aircraft-cargo-chip", "Cargo " + format(cargoUsed) + " / " + format(cargoCapacity) + " kg");
  displayId("aircraft-fuel-chip", "Fuel " + format(fuel) + " / " + format(fuelCapacity) + " L");
  displayId("aircraft-speed-chip", "Speed " + format(speed) + " km/h");
  displayId("aircraft-range-chip", "Range " + format(range) + " km");
  displayId("aircraft-speed", format(speed) + " km/h");
  displayId("aircraft-burn", formatDetailed(burn * 100) + " L / 100 km");
  displayId("aircraft-range", format(range) + " km");
  displayId("aircraft-cargo", format(cargoUsed) + " / " + format(cargoCapacity) + " kg");
  displayId("aircraft-fuel", format(fuel) + " / " + format(fuelCapacity) + " L");
  displayId("aircraft-upgrade-count", upgrades.length + " / " + format(flight.upgrade_slots || 0) + " installed");
  displayId("aircraft-distance", format(flight.total_distance_km || 0) + " km");
  displayId("aircraft-flight-time", duration(flight.total_flight_time || 0));
  displayId("aircraft-last-service", lastService == null ? "Never serviced" : duration(gameTime - lastService) + " ago");

  const list = byId("aircraft-upgrade-list");
  if (list) {
    list.replaceChildren();
    if (!upgrades.length) {
      const empty = document.createElement("li");
      empty.className = "aircraft-empty-upgrades";
      empty.textContent = "No upgrades installed";
      list.append(empty);
    }
    for (const upgrade of upgrades) {
      const row = document.createElement("li");
      row.className = "aircraft-upgrade-row";
      const label = document.createElement("span");
      label.className = "aircraft-upgrade-name";
      const icon = document.createElement("span");
      icon.className = "aircraft-upgrade-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "✦";
      const name = document.createElement("span");
      name.textContent = (upgrade.name || upgrade.code || "Aircraft upgrade") + " · Level " + upgrade.level;
      label.append(icon, name);
      const bonus = document.createElement("span");
      bonus.className = "aircraft-upgrade-bonus";
      const bonusLabels = [
        [upgrade.cargo_capacity_bonus, value => "+" + value + " cargo slots"],
        [upgrade.fuel_capacity_bonus, value => "+" + format(value) + " L fuel"],
        [upgrade.speed_bonus_pct, value => "+" + format(value) + "% speed"],
        [upgrade.fuel_efficiency_bonus_pct, value => "−" + format(value) + "% fuel burn"],
        [upgrade.condition_loss_reduction_pct, value => "−" + format(value) + "% wear"]
      ];
      const activeBonus = bonusLabels.find(([value]) => Number(value) > 0);
      bonus.textContent = activeBonus ? activeBonus[1](Number(activeBonus[0])) + " per level" : upgrade.description || "Installed";
      row.append(label, bonus);
      list.append(row);
    }
  }
  const banner = byId("aircraft-service-due");
  banner?.classList.toggle("is-overdue", serviceRemaining <= 0);
  displayId("aircraft-service-message", serviceRemaining <= 0
    ? "Service overdue by " + duration(-serviceRemaining) + " · Condition " + format(condition) + "%"
    : "Next service due in " + duration(serviceRemaining) + " · Condition " + format(condition) + "%");
  const dialog = byId("aircraft-dialog");
  if (dialog && !dialog.open) dialog.showModal();
}

function showInventory() {
  if (!saved) return;
  const { cargo, cargo_capacity: capacity } = saved.flight;
  const items = cargo?.items || [];
  const occupied = cargo?.occupied_slots ?? 0;
  display("inventory-capacity", format(occupied) + " of " + format(capacity) + " slots");
  byId("inventory-cargo-fill").style.width = (capacity ? Math.min(100, occupied / capacity * 100) : 0) + "%";
  byId("inventory-empty").hidden = items.length > 0;
  const list = byId("inventory-cargo");
  list.replaceChildren();
  display("inventory-item-name", "Cargo details");
  display("inventory-item-info", "Select an item to see its details.");
  byId("inventory-item-restriction").hidden = true;

  for (const item of items) {
    const delivery = item.source === "delivery";
    const metrics = formatDetailed(item.weight_kg * item.quantity) + " kg · " +
      format(item.cargo_size * item.quantity) + " slots";
    const row = document.createElement("li");
    const button = document.createElement("button");
    const icon = document.createElement("span");
    const detail = document.createElement("span");
    const title = document.createElement("strong");
    const meta = document.createElement("span");
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
    icon.className = "jobs-icon";
    icon.setAttribute("aria-hidden", "true");
    title.textContent = item.name + " × " + format(item.quantity);
    const cargoLabel = delivery ? "Delivery #" + item.delivery_id + " to " +
      deliveryAirportLabel(item.destination_name, item.destination) + " · " : "";
    meta.textContent = cargoLabel + metrics;
    detail.append(title, meta);
    button.append(icon, detail);
    button.addEventListener("click", () => {
      list.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-pressed", "true");
      display("inventory-item-name", title.textContent);
      display("inventory-item-info", cargoLabel + metrics);
      byId("inventory-item-restriction").hidden = !delivery;
    });
    row.append(button);
    list.append(row);
  }
  list.querySelector("button")?.click();
  byId("aircraft-inventory").showModal();
}

 
// FUEL TRADING
 

function tradeMarket() {
  const flight = saved?.flight;
  if (!flight) return null;
  return flight.market || (saved.source === "local"
    ? { buy_price: 2, sell_price: 1 }
    : null);
}

// Whole litres the player can actually transact in the given (default current) direction.
function tradeMaxQuantity(direction = tradeType) {
  const flight = saved?.flight;
  const market = tradeMarket();
  if (!flight || !market) return 0;
  const fuel = Math.max(0, Number(flight.fuel) || 0);
  const capacity = Math.max(0, Number(flight.fuel_capacity) || 0);
  const money = Math.max(0, Number(flight.money) || 0);
  if (direction === "sell") return Math.floor(fuel);
  const tankRoom = Math.floor(Math.max(0, capacity - fuel));
  const price = Number(market.buy_price);
  if (!Number.isFinite(price) || price <= 0) return tankRoom;
  const affordable = Math.floor(money / price + 1e-9);
  return Math.max(0, Math.min(tankRoom, affordable));
}

function calculateTrade() {
  if (!saved?.flight) {
    return { error: "No active flight." };
  }

  const market = tradeMarket();
  if (!market) {
    return { error: "Fuel trading is unavailable at this airport." };
  }

  const quantity = Number(byId("fuel-quantity")?.value);
  const buyPrice = Number(market.buy_price);
  const sellPrice = Number(market.sell_price);

  const price = tradeType === "buy" ? buyPrice : sellPrice;
  const total = round2(quantity * price);

  const money = Number(saved.flight.money) || 0;
  const fuel = Number(saved.flight.fuel) || 0;
  const capacity = Number(saved.flight.fuel_capacity) || 0;
  const max = tradeMaxQuantity();

  const projectedMoney =
    tradeType === "buy" ? money - total : money + total;

  const projectedFuel =
    tradeType === "buy" ? fuel + quantity : fuel - quantity;

  let error = "";

  if (!Number.isInteger(quantity) || quantity <= 0) {
    error = "Enter a valid fuel quantity.";
  } else if (!Number.isFinite(price) || price <= 0) {
    error = "Fuel price is unavailable.";
  } else if (tradeType === "buy" && total > money) {
    error = "Not enough money.";
  } else if (tradeType === "buy" && projectedFuel > capacity) {
    error = "Not enough tank capacity.";
  } else if (tradeType === "sell" && quantity > fuel) {
    error = "Not enough fuel to sell.";
  }

  return {
    quantity,
    price,
    total,
    money,
    fuel,
    capacity,
    max,
    projectedMoney,
    projectedFuel,
    error
  };
}

function setTradeQuantity(value) {
  const input = byId("fuel-quantity");
  if (!input) return;
  const max = Number(input.max) || 0;
  const clamped = Math.max(0, Math.min(max, Math.round(Number(value) || 0)));
  input.value = String(clamped);
  const exact = byId("fuel-quantity-exact");
  if (exact && exact !== document.activeElement) exact.value = String(clamped);
  updateTradePreview();
}

function moneyLabel(value) {
  return Number.isFinite(Number(value)) ? "$" + formatDetailed(value) : "—";
}

function fuelLabel(value) {
  return Number.isFinite(Number(value)) ? formatDetailed(value) + " L" : "—";
}

const tradeVerbs = { buy: "Refuel", sell: "Sell" };

function updateTradePreview(clearTransactionError = true) {
  const trade = calculateTrade();
  const market = tradeMarket() || {};
  const buying = tradeType === "buy";
  const max = trade.max || 0;
  const quantity = Number.isFinite(trade.quantity) ? trade.quantity : 0;

  // Feed the slider + exact input their allowed range.
  const slider = byId("fuel-quantity");
  if (slider) {
    slider.max = String(max);
    if (Number(slider.value) > max) slider.value = String(max);
  }
  const exact = byId("fuel-quantity-exact");
  if (exact) {
    exact.max = String(max);
    if (document.activeElement !== exact) exact.value = String(Number(slider?.value) || 0);
  }

  const buyPrice = Number(market.buy_price);
  const sellPrice = Number(market.sell_price);
  display("buy-price", Number.isFinite(buyPrice) ? "$" + buyPrice.toFixed(2) + " / L" : "—");
  display("sell-price", Number.isFinite(sellPrice) ? "$" + sellPrice.toFixed(2) + " / L" : "—");

  // Current fuel meter + percentage pill.
  const capacity = Number(trade.capacity) || 0;
  const fuel = Number(trade.fuel) || 0;
  const pct = capacity > 0 ? Math.max(0, Math.min(100, Math.round(fuel / capacity * 100))) : 0;
  display("current-fuel", capacity > 0 ? formatDetailed(fuel) + " / " + formatDetailed(capacity) + " L" : "—");
  display("current-fuel-copy", fuelLabel(fuel));
  const fill = byId("fuel-level-fill");
  if (fill) fill.style.width = pct + "%";
  display("fuel-level-pct", pct + "%");

  // Refuel amount readout + hint + slider caption.
  display("refuel-amount", quantity ? formatDetailed(quantity) + " L" : "0 L");
  const hint = buying ? "of " + format(max) + " L available" : "of " + format(Math.floor(fuel)) + " L loaded";
  display("refuel-hint", hint);
  display("refuel-max", "Max " + format(max) + " L");

  // Summary + projected balances.
  display("unit-price", Number.isFinite(trade.price) ? "$" + trade.price.toFixed(2) + " / L" : "—");
  display("transaction-total", Number.isFinite(trade.total) ? moneyLabel(trade.total) : "—");
  display("current-money", moneyLabel(trade.money));
  display("projected-money", moneyLabel(trade.projectedMoney));
  display("projected-money-copy", moneyLabel(trade.projectedMoney));
  display("projected-fuel", fuelLabel(trade.projectedFuel));

  const errorElement = byId("trade-error");

  if (errorElement) {
    if (trade.error) {
      errorElement.textContent = trade.error;
      errorElement.hidden = false;
    } else if (clearTransactionError) {
      errorElement.textContent = "";
      errorElement.hidden = true;
    }
  }

  const status = byId("trade-status");
  if (status) {
    if (max <= 0) {
      status.textContent = buying ? "The tank is full." : "There is no fuel to sell.";
      status.hidden = false;
    } else if (quantity > 0) {
      // The confirm button already spells out the amount and cost.
      status.textContent = "";
      status.hidden = true;
    } else {
      status.textContent = "Choose how much fuel to " + (buying ? "buy" : "sell") + ".";
      status.hidden = false;
    }
  }

  const fullButton = byId("refuel-full");
  if (fullButton) {
    fullButton.textContent = buying ? "Full tank" : "Sell all";
    fullButton.disabled = max <= 0 || quantity >= max;
  }

  const confirmButton = byId("confirm-trade");

  if (confirmButton) {
    const verb = tradeVerbs[buying ? "buy" : "sell"];
    confirmButton.textContent = quantity
      ? verb + " " + formatDetailed(quantity) + " L · " + moneyLabel(trade.total)
      : "Review transaction";
    confirmButton.disabled = Boolean(trade.error) || quantity <= 0;
  }
}

function setTradeType(type) {
  tradeType = type;

  const buyButton = byId("trade-buy");
  const sellButton = byId("trade-sell");

  if (buyButton) {
    buyButton.classList.toggle("active", type === "buy");
    buyButton.setAttribute("aria-pressed", String(type === "buy"));
  }
  if (sellButton) {
    sellButton.classList.toggle("active", type === "sell");
    sellButton.setAttribute("aria-pressed", String(type === "sell"));
  }

  // Keep the amount valid for the new direction's max.
  const slider = byId("fuel-quantity");
  if (slider) {
    const max = tradeMaxQuantity(type);
    slider.max = String(max);
    if (Number(slider.value) > max) slider.value = String(max);
    const exact = byId("fuel-quantity-exact");
    if (exact) {
      exact.max = String(max);
      exact.value = slider.value;
    }
  }

  updateTradePreview();
}

async function confirmTrade() {
  if (!saved?.flight) return;

  const trade = calculateTrade();

  if (trade.error) {
    updateTradePreview();
    return;
  }

  const confirmButton = byId("confirm-trade");
  if (confirmButton) confirmButton.disabled = true;

  try {
    if (saved.source === "local") {
      const direction = tradeType === "buy" ? 1 : -1;
      const nextFlight = {
        ...saved.flight,
        fuel: round2(trade.fuel + direction * trade.quantity),
        money: round2(trade.projectedMoney)
      };
      saved = saveFlight("local", nextFlight);
      updatePanel(nextFlight);
      window.MapApp?.setFlight(nextFlight);
      addEvent(
        tradeType === "buy" ? "Bought fuel" : "Sold fuel",
        (tradeType === "buy" ? "−$" : "+$") + format(trade.total)
      );
      byId("fuel-trade")?.close();
      return;
    }

    const { saved: next, result } = await sendCommand(
      saved.flight,
      "trade_fuel",
      {
        direction: tradeType,
        litres: trade.quantity
      }
    );

    saved = next;

    updatePanel(next.flight);
    window.MapApp?.setFlight(next.flight);
    window.MapApp?.closePopup();

    addEvent(
      tradeType === "buy" ? "Bought fuel" : "Sold fuel",
      (tradeType === "buy" ? "−$" : "+$") +
        format(result?.total_price ?? trade.total)
    );

    if (typeof loadRoutes === "function") loadRoutes();

    const dialog = byId("fuel-trade");
    if (dialog?.open) dialog.close();
  } catch (error) {
    const errorElement = byId("trade-error");

    if (errorElement) {
      errorElement.hidden = false;
      errorElement.textContent = error.message || "Transaction failed.";
    }
  } finally {
    updateTradePreview(false);
  }
}

function openFuelTrade() {
  if (!saved?.flight) return;

  const dialog = byId("fuel-trade");

  if (!dialog) {
    showInfo(
      "Fuel Trading",
      "The fuel trading dialog could not be found. Check the fuel-trade element in index.html."
    );
    return;
  }

  setTradeType("buy");

  // Default to a sensible partial fill rather than an arbitrary 1 L.
  const slider = byId("fuel-quantity");
  if (slider) {
    const max = tradeMaxQuantity("buy");
    const defaultFill = max > 0 ? Math.min(max, Math.max(10, Math.round(max / 2))) : 0;
    slider.max = String(max);
    slider.value = String(defaultFill);
  }
  const exact = byId("fuel-quantity-exact");
  if (exact) exact.value = String(Number(slider?.value) || 0);
  const errorElement = byId("trade-error");
  if (errorElement) errorElement.hidden = true;

  if (!dialog.open) dialog.showModal();

  updateTradePreview();
}

 
// GAME RESULTS
 

function getCompletionReason(flight) {
  switch (flight.end_reason) {
    case "money":
      return "You reached the required money target.";

    case "reputation":
      return "You reached the required reputation target.";

    case "aircraft_destroyed":
      return "Your aircraft was destroyed.";

    case "cannot_refuel":
      return "You cannot continue your journey because you cannot afford the required fuel.";

    default:
      return flight.status === "won"
        ? "You successfully completed the game."
        : "Your game has ended.";
  }
}

function showGameResult(flight) {
  if (!flight) return;

  const result = byId("game-result");
  if (!result) return;

  const victory = flight.status === "won";

  display("result-title", victory ? "VICTORY!" : "GAME OVER");

  const banner = byId("result-banner");
  if (banner) banner.classList.toggle("defeat", !victory);

  display("result-reason", getCompletionReason(flight));
  display("result-money", Number(flight.money ?? 0).toFixed(2));
  display("result-fuel", (Number(flight.fuel) || 0) + " L");
  display(
    "result-condition",
    (Number(flight.aircraft_condition) || 0) + "%"
  );
  display("result-reputation", flight.reputation ?? 0);
  display("result-airport", flight.location?.ident || "—");

  if (!result.open) result.showModal();
}

 
// FLIGHT MANAGEMENT
 

async function openFlight(action) {
  if (pending) return;

  if (action === "new" && !readAccount()) {
    pendingNewFlight = true;
    showClaim();
    return;
  }

  pending = true;
  const epoch = sessionEpoch;

  for (const id of ["new", "continue", "back"]) {
    const button = byId(id);
    if (button) button.disabled = true;
  }

  try {
    if (action === "new") {
      display("message", "Starting flight…");
      saved = await startFlight();
    } else {
      display("message", "Loading flight…");
      saved = await resumeFlight();
    }

    // A sign-out, sign-in or newer request happened while this one was in
    // flight; its result must not replace the current flight.
    if (!sessionCurrent(epoch)) return;

    events = [];

    updatePanel(saved.flight);
    showScreen("game");

    addEvent(action === "new" ? "Flight started" : "Flight resumed");

    if (window.MapApp) await MapApp.show(saved.flight);

    if (!sessionCurrent(epoch)) return;

    if (typeof loadRoutes === "function") {
      await loadRoutes();
    }

    if (
      saved.flight.status === "won" ||
      saved.flight.status === "lost"
    ) {
      showGameResult(saved.flight);
    }
  } catch (error) {
    if (!sessionCurrent(epoch) || error.message === "SESSION_CHANGED") return;
    display("message", error.message);
    showScreen("start");
  } finally {
    pending = false;

    const back = byId("back");
    const newButton = byId("new");
    const continueButton = byId("continue");

    if (back) back.disabled = false;
    if (newButton) newButton.disabled = false;
    if (continueButton) continueButton.disabled = !saved || !sessionCurrent(epoch);
  }
}

 
// USERNAME AND ACCOUNT
 

function usernameLooksValid(value) {
  return /^[A-Za-z0-9_]{3,20}$/.test(value);
}

async function checkUsernameAvailability() {
  const value = byId("username").value.trim();
  const status = byId("username-status");

  if (!value) {
    status.textContent = "";
    status.className = "username-status";
    return;
  }

  if (!usernameLooksValid(value)) {
    status.textContent =
      "3–20 characters · letters, numbers and underscores";
    status.className = "username-status invalid";
    return;
  }

  status.textContent = "Checking…";
  status.className = "username-status";

  try {
    await checkUsername(value);

    if (byId("username").value.trim() === value) {
      status.textContent = "Available";
      status.className = "username-status available";
    }
  } catch (error) {
    if (byId("username").value.trim() !== value) return;

    status.textContent =
      error.status === 409 ? "Already taken" : error.message;

    status.className = "username-status invalid";
  }
}

async function claimUsername() {
  const username = byId("username").value.trim();

  if (!usernameLooksValid(username)) {
    display(
      "claim-message",
      "Use 3–20 characters: letters, numbers and underscores."
    );
    byId("username").focus();
    return;
  }

  byId("claim-username").disabled = true;
  byId("load-progress").disabled = true;

  display("claim-message", "Claiming username…");

  try {
    const data = await registerUsername(username);

    pendingNewFlight = true;

    display("claim-message", "");

    showRecoveryKey(data.username, data.plain_key);
  } catch (error) {
    display("claim-message", error.message);
  } finally {
    byId("claim-username").disabled = false;
    byId("load-progress").disabled = false;
  }
}

async function loadProgress() {
  const key = byId("recovery-key").value.trim();

  if (!key) {
    display(
      "claim-message",
      "Paste the recovery key you received when claiming a username."
    );
    byId("recovery-key").focus();
    return;
  }

  byId("load-progress").disabled = true;
  byId("claim-username").disabled = true;

  display("claim-message", "Verifying recovery key…");

  try {
    const epoch = sessionEpoch;
    const data = await verifyPlayerKey(key, byId("username").value.trim());

    if (!sessionCurrent(epoch)) return;

    display("claim-message", "Signed in as @" + data.username + ".");

    await showStart();

    if (saved) await openFlight("continue");
  } catch (error) {
    display("claim-message", error.message);
  } finally {
    byId("load-progress").disabled = false;
    byId("claim-username").disabled = false;
  }
}

function showRecoveryKey(username, key, message) {
  const regenerated = Boolean(message);
  display("recovery-title", regenerated ? "New recovery key" : "Username claimed!");
  display(
    "recovery-continue",
    regenerated ? "Done" : "Continue to Game"
  );
  display(
    "recovery-welcome",
    message
      ? message + " Welcome, @" + username + "."
      : "Welcome, @" + username + ". Your pilot profile is ready."
  );

  display("recovery-key-value", key);
  display("copy-key-status", "");

  const dialog = byId("recovery-key-dialog");

  if (dialog && !dialog.open) dialog.showModal();
}

async function copyRecoveryKey() {
  const key = byId("recovery-key-value").textContent;

  try {
    await navigator.clipboard.writeText(key);
    display("copy-key-status", "Copied");
  } catch {
    display(
      "copy-key-status",
      "Select the key and copy it manually."
    );
  }
}

async function startOver() {
  if (!window.confirm("Delete the saved flight and start over?")) return;

  try {
    if (saved?.source === "server" && saved.flight?.id) {
      await deleteFlight(saved.flight.id);
    }
  } catch (error) {
    display("message", error.message);
    return;
  }

  resetSession("start");
  await showStart();
}

function signOut() {
  if (
    !window.confirm(
      "Sign out? You need the recovery key to load this pilot again."
    )
  ) {
    return;
  }

  clearAccount();
  resetSession("home");
  showStart();
}

 
// EVENT HANDLERS
 

byId("play").onclick = showStart;

// Sub-screens opened from home or the start screen return to where they came from.
let previousScreen = "home";

function openSubScreen(name) {
  const current = ["home", "start", "claim", "settings", "pilot"]
    .find(id => !byId(id).hidden);
  // Remember where to return to, without pushing a sub-screen onto itself.
  if (current && current !== name) previousScreen = current;
  renderPilot();
  // Screen-specific setup lives in the screen modules (settings.js etc.).
  const enter = name === "settings" ? window.showSettings
    : name === "pilot" ? window.openPilotProfile
      : null;
  if (typeof enter === "function") {
    enter(true);
    return;
  }
  showScreen(name);
}

byId("back").onclick = () => {
  if (["claim", "settings", "pilot"].includes(
    ["home", "start", "claim", "settings", "pilot"].find(id => !byId(id).hidden)
  )) {
    showScreen(previousScreen);
  } else {
    showScreen("home");
  }
};

byId("new").onclick = () => openFlight("new");
byId("continue").onclick = () => openFlight("continue");
byId("start-over").onclick = startOver;
byId("open-claim").onclick = () => openSubScreen("claim");
byId("open-settings").onclick = () => openSubScreen("settings");
byId("open-pilot").onclick = () => openSubScreen("pilot");
byId("sign-out").onclick = signOut;
byId("claim-username").onclick = claimUsername;
byId("load-progress").onclick = loadProgress;

byId("username").addEventListener("input", () => {
  clearTimeout(usernameCheckTimer);
  usernameCheckTimer = setTimeout(checkUsernameAvailability, 350);
});

byId("recovery-key").addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    loadProgress();
  }
});

byId("copy-recovery-key").onclick = copyRecoveryKey;

byId("recovery-continue").onclick = () => {
  byId("recovery-key-dialog").close();

  if (pendingNewFlight) {
    pendingNewFlight = false;
    openFlight("new");
  } else if (!byId("settings").hidden || !byId("pilot").hidden) {
    // Keep the pilot on the screen they were using after regenerating a key.
    if (!byId("pilot").hidden) openPilotProfile();
  } else {
    showStart();
  }
};

byId("pause").onclick = () => byId("menu").showModal();
byId("resume").onclick = () => byId("menu").close();

byId("main-menu").onclick = () => {
  byId("menu").close();
  showScreen("home");
};

byId("refuel").onclick = openFuelTrade;
byId("service").onclick = service;
byId("service-level")?.addEventListener("input", updateServicePreview);
document.querySelectorAll(".service-level-labels [data-level]").forEach(label => {
  label.addEventListener("click", () => {
    const level = byId("service-level");
    if (!level) return;
    level.value = label.dataset.level;
    updateServicePreview();
  });
});
byId("confirm-service")?.addEventListener("click", confirmService);
byId("view-stats").onclick = showAircraftStats;
byId("open-inventory").onclick = showInventory;
byId("show-delivery-destination").onclick = () =>
  window.MapApp?.showDeliveryDestination(flightDeliveries(saved?.flight)[0]?.destination);
byId("view-active-deliveries").onclick = () => {
  if (!saved) return;
  renderDeliveries(saved.flight);
  byId("active-deliveries-dialog").showModal();
};

// Fuel trading controls.
// These are optional so the rest of the app still loads if the
// trading dialog has not yet been added to index.html.

byId("trade-buy")?.addEventListener("click", () => {
  setTradeType("buy");
});

byId("trade-sell")?.addEventListener("click", () => {
  setTradeType("sell");
});

byId("fuel-quantity")?.addEventListener("input", event => {
  setTradeQuantity(event.target.value);
});

byId("fuel-quantity-exact")?.addEventListener("input", event => {
  setTradeQuantity(event.target.value);
});

byId("quantity-minus")?.addEventListener("click", () => {
  const input = byId("fuel-quantity");
  if (!input) return;
  setTradeQuantity(Number(input.value || 0) - 1);
});

byId("quantity-plus")?.addEventListener("click", () => {
  const input = byId("fuel-quantity");
  if (!input) return;
  setTradeQuantity(Number(input.value || 0) + 1);
});

byId("refuel-full")?.addEventListener("click", () => {
  const slider = byId("fuel-quantity");
  if (!slider) return;
  setTradeQuantity(Number(slider.max) || 0);
});

byId("confirm-trade")?.addEventListener("click", confirmTrade);

// Add a button with id="open-fuel-trade" in index.html
// if you want a separate button to open the trading dialog.

byId("open-fuel-trade")?.addEventListener("click", openFuelTrade);

// Result dialog buttons.

byId("result-new-game")?.addEventListener("click", () => {
  const result = byId("game-result");
  if (result?.open) result.close();

  openFlight("new");
});

byId("result-main-menu")?.addEventListener("click", () => {
  const result = byId("game-result");
  if (result?.open) result.close();

  showScreen("home");
});

for (const button of document.querySelectorAll("[data-close]")) {
  button.onclick = () => {
    byId(button.dataset.close)?.close();
  };
}

document.addEventListener("keydown", event => {
  if (
    event.key === "Escape" &&
    !byId("game").hidden &&
    !byId("pause").disabled &&
    !document.querySelector("dialog[open]")
  ) {
    event.preventDefault();
    byId("menu").showModal();
  }
});

 
// BACKEND HEALTH CHECK
 

async function checkHealth() {
  try {
    const res = await fetch("/api/health");

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();

    console.log("Backend:", data.status);
  } catch (err) {
    console.warn("Backend offline:", err.message);
  }
}

renderEvents();
checkHealth();
