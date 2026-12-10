"use strict";

const byId = id => document.getElementById(id);
const displayValues = new Map();

function display(id, value) {
  const element = byId(id);
  if (element) {
    displayValues.set(element, String(value));
    element.dataset.localizedDisplay = "true";
    element.textContent = translateText(String(value));
  }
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
  game: "pause",
  settings: "language-select",
  leaderboard: "leaderboard-refresh"
};

const screenLabels = {
  home: "Plane Survival",
  start: "Start Game",
  claim: "Claim Username",
  game: "Plane Survival",
  settings: "Settings",
  leaderboard: "Leaderboards"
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
for (const id of ["home", "start", "claim", "game", "settings", "leaderboard"]) {
    const section = byId(id);
    if (section) section.hidden = id !== name;
  }

  const bar = byId("bar");
  if (bar) bar.hidden = name === "game";

  const back = byId("back");
  if (back) back.hidden = !["start", "claim", "leaderboard"].includes(name);

  display("caption", screenLabels[name] || "Plane Survival");

  const target = byId(screenFocus[name]);
  if (target && !target.disabled) target.focus();
}

// SETTINGS AND LOCALIZATION

let screenBeforeSettings = "home";
const LANGUAGE_STORAGE_KEY = "plane-survival-language";

const translations = {
  "Plane Survival": "Plane Survival",
  "Play": "Pelaa",
  "Settings": "Asetukset",
  "Leaderboards": "Tulostaulukko",
  "Back": "Takaisin",
  "Customize your game experience.": "Muokkaa pelikokemustasi.",
  "Language": "Kieli",
  "Start Game": "Aloita peli",
  "Not signed in": "Et ole kirjautunut sisään",
  "Claim a username to save progress in the database.": "Luo käyttäjänimi tallentaaksesi pelin edistymisen.",
  "Claim username": "Luo käyttäjänimi",
  "Sign out": "Kirjaudu ulos",
  "Saved Flight": "Tallennettu lento",
  "No saved flight": "Ei tallennettua lentoa",
  "Start a new flight below.": "Aloita uusi lento alta.",
  "Continue": "Jatka",
  "Aircraft": "Lentokone",
  "Starter aircraft": "Aloituslentokone",
  "Assigned at departure": "Määritetään lähdettäessä",
  "New Flight": "Uusi lento",
  "Casual": "Rentouttava",
  "Standard": "Normaali",
  "Realistic": "Realistinen",
  "Generous fuel and cheaper repairs": "Runsaasti polttoainetta ja edullisemmat korjaukset",
  "Balanced economy and weather": "Tasapainoinen talous ja sää",
  "Harsh weather and tight margins": "Vaikeat sääolosuhteet ja niukat resurssit",
  "Difficulty affects fuel and payouts": "Vaikeustaso vaikuttaa polttoaineeseen ja palkkioihin",
  "Start Over...": "Aloita alusta...",
  "Start New Flight": "Aloita uusi lento",
  "Claim your callsign": "Luo lentäjän kutsutunnus",
  "Register a pilot name or restore progress with a recovery key.": "Rekisteröi lentäjän nimi tai palauta edistyminen palautusavaimella.",
  "Username": "Käyttäjänimi",
  "Claim Username": "Luo käyttäjänimi",
  "Recovery key": "Palautusavain",
  "Load Progress": "Lataa edistyminen",
  "Event Log": "Tapahtumaloki",
  "Fuel": "Polttoaine",
  "Player": "Pelaaja",
  "Balance": "Saldo",
  "Active delivery": "Aktiivinen toimitus",
  "No active delivery.": "Ei aktiivista toimitusta.",
  "Current Airport": "Nykyinen lentokenttä",
  "View jobs": "Näytä tehtävät",
  "Fuel Market": "Polttoainemarkkinat",
  "Service": "Huolto",
  "Resume": "Jatka",
  "Flight destinations": "Lentokohteet",
  "Main menu": "Päävalikko",
  "Victory!": "Voitto!",
  "GAME OVER": "PELI PÄÄTTYI",
  "Open Log": "Avaa loki",
  "New Game": "Uusi peli",
  "Main Menu": "Päävalikko",
  "Buy Fuel": "Osta polttoainetta",
  "Sell Fuel": "Myy polttoainetta",
  "Confirm Transaction": "Vahvista tapahtuma",
  "Projected balances": "Ennustetut saldot",
  "Final Statistics": "Lopputilastot",
  "Money:": "Rahat:",
  "Fuel:": "Polttoaine:",
  "Aircraft condition:": "Lentokoneen kunto:",
  "Reputation:": "Maine:",
  "Final airport:": "Viimeinen lentokenttä:",
  "Game history": "Pelihistoria",
  "Load more": "Lataa lisää",
  "Retry": "Yritä uudelleen",
  "Available": "Käytettävissä",
  "Already taken": "Käyttäjänimi on jo varattu",
  "No events yet": "Ei tapahtumia vielä"
};

function readLanguagePreference() {
  try {
    return localStorage.getItem(LANGUAGE_STORAGE_KEY) === "fi" ? "fi" : "en";
  } catch {
    return "en";
  }
}

function saveLanguagePreference(language) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Language still works for this session.
  }
}

let currentLanguage = readLanguagePreference();

const originalTextNodes = new WeakMap();
const originalAttributes = new WeakMap();

function translateText(value) {
  const text = String(value);
  return currentLanguage === "fi" ? (translations[text] || text) : text;
}

function applyTranslations(root = document.body) {
  // Re-render text assigned through display(), including dynamic values.
  for (const [element, original] of displayValues) {
    if (element.isConnected) element.textContent = translateText(original);
    else displayValues.delete(element);
  }

  // Translate static HTML text while retaining its original English text,
  // so switching back to English works reliably.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  for (const node of nodes) {
    if (node.parentElement?.closest("[data-localized-display='true']")) continue;
    if (!originalTextNodes.has(node)) {
      originalTextNodes.set(node, node.textContent);
    }
    const original = originalTextNodes.get(node);
    const trimmed = original.trim();
    if (!trimmed) continue;
    const translated = translateText(trimmed);
    node.textContent = original.replace(trimmed, translated);
  }

  root.querySelectorAll("[placeholder], [aria-label], [title]").forEach(element => {
    let originals = originalAttributes.get(element);
    if (!originals) {
      originals = {};
      for (const attribute of ["placeholder", "aria-label", "title"]) {
        if (element.hasAttribute(attribute)) {
          originals[attribute] = element.getAttribute(attribute);
        }
      }
      originalAttributes.set(element, originals);
    }
    for (const [attribute, original] of Object.entries(originals)) {
      element.setAttribute(attribute, translateText(original));
    }
  });
}

function openSettings() {
  const visibleScreen = ["home", "start", "claim", "game"]
    .find(id => !byId(id)?.hidden);

  screenBeforeSettings = visibleScreen || "home";

  const menu = byId("menu");
  if (menu?.open) menu.close();

  const languageSelect = byId("language-select");
  if (languageSelect) languageSelect.value = currentLanguage;

  showScreen("settings");
}

function closeSettings() {
  showScreen(screenBeforeSettings);
}

function changeLanguage(language) {
  currentLanguage = language === "fi" ? "fi" : "en";
  saveLanguagePreference(currentLanguage);
  document.documentElement.lang = currentLanguage;
  applyTranslations();
}

async function loadLeaderboard() {
  const list = byId("leaderboard-list");
  if (!list) return;

  list.replaceChildren();

  const loading = document.createElement("li");
  loading.className = "leaderboard-message";
  loading.textContent = "Loading leaderboard...";
  list.append(loading);

  const refresh = byId("leaderboard-refresh");
  if (refresh) refresh.disabled = true;

  try {
    const response = await fetch("/api/leaderboard?sort=reputation&limit=10");

    if (!response.ok) {
      throw new Error("Leaderboard is currently unavailable.");
    }

    const data = await response.json();
    const players = Array.isArray(data.entries)
  ? data.entries
  : Array.isArray(data.leaderboard)
    ? data.leaderboard
    : [];

    list.replaceChildren();

    if (players.length === 0) {
      const empty = document.createElement("li");
      empty.className = "leaderboard-message";
      empty.textContent = "No pilots on the leaderboard yet.";
      list.append(empty);
      return;
    }

    players.slice(0, 10).forEach((player, index) => {
      const row = document.createElement("li");
      row.className = "leaderboard-row";

      const rank = document.createElement("span");
      rank.className = "leaderboard-rank";
      rank.textContent = "#" + (player.rank || index + 1);

      const pilot = document.createElement("span");
      pilot.className = "leaderboard-player";
      pilot.textContent =
        player.display_name || player.username || "Unknown pilot";

      const reputation = document.createElement("span");
      reputation.className = "leaderboard-reputation";
      reputation.textContent = String(player.reputation ?? 0) + " REP";

      row.append(rank, pilot, reputation);
      list.append(row);
    });
  } catch (error) {
    list.replaceChildren();

    const message = document.createElement("li");
    message.className = "leaderboard-message";
    message.textContent = "Could not load leaderboard. Please try again.";
    list.append(message);
  } finally {
    if (refresh) refresh.disabled = false;
  }
}

async function openLeaderboard() {
  showScreen("leaderboard");
  await loadLeaderboard();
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

  const claimButton = byId("open-claim");
  if (claimButton) claimButton.hidden = Boolean(account);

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
    empty.textContent = translateText("No events yet");
    list.append(empty);
    return;
  }

  for (const event of events) {
    const row = document.createElement("li");

    const label = document.createElement("span");
    label.textContent = translateText(event.text);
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

// GAME PANEL

function updatePanel(flight) {
  if (!flight) return;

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

  const delivery = flight.active_delivery;
  let deliveryText = "No active delivery.";

  if (delivery) {
    const remaining = delivery.deadline_game_time - flight.game_time;

    deliveryText =
      delivery.origin +
      " → " +
      delivery.destination +
      " · Payment $" +
      formatDetailed(delivery.reward_money);

    if (delivery.deadline_game_time != null) {
      deliveryText +=
        remaining < 0
          ? " · Overdue"
          : " · " + remaining + " min remaining";
    }
  }

  display("active-delivery", deliveryText);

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

function openService(kind) {
  if (!saved) return;

  const flight = saved.flight;

  showInfo(
    kind + " · " + codeFor(flight.location.ident),
    "No delivery jobs are available at this airport yet."
  );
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
      name.textContent = upgrade.name || upgrade.code || "Aircraft upgrade";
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
      bonus.textContent = activeBonus ? activeBonus[1](Number(activeBonus[0])) : upgrade.description || "Installed";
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

  const capacity = Number(saved.flight.cargo_capacity) || 0;

  showInfo(
    "Inventory · " + codeFor(saved.flight.location.ident),
    "Cargo capacity: " + format(capacity) + " kg\nNo cargo loaded."
  );
}

// FUEL TRADING

function calculateTrade() {
  if (!saved?.flight) {
    return { error: "No active flight." };
  }

  const flight = saved.flight;
  const market = flight.market || (saved.source === "local"
    ? { buy_price: 2, sell_price: 1 }
    : null);

  if (!market) {
    return { error: "Fuel trading is unavailable at this airport." };
  }

  const quantity = Number(byId("fuel-quantity")?.value);
  const buyPrice = Number(market.buy_price);
  const sellPrice = Number(market.sell_price);

  const price = tradeType === "buy" ? buyPrice : sellPrice;
  const total = round2(quantity * price);

  const money = Number(flight.money) || 0;
  const fuel = Number(flight.fuel) || 0;
  const capacity = Number(flight.fuel_capacity) || 0;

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
    projectedMoney,
    projectedFuel,
    error
  };
}

function updateTradePreview(clearTransactionError = true) {
  const trade = calculateTrade();
  const market = saved?.flight?.market || (saved?.source === "local"
    ? { buy_price: 2, sell_price: 1 }
    : {});

  display("buy-price", Number.isFinite(Number(market.buy_price)) ? Number(market.buy_price).toFixed(2) : "—");
  display("sell-price", Number.isFinite(Number(market.sell_price)) ? Number(market.sell_price).toFixed(2) : "—");

  display(
    "unit-price",
    Number.isFinite(trade.price) ? trade.price.toFixed(2) : "—"
  );

  display(
    "transaction-total",
    Number.isFinite(trade.total) ? trade.total.toFixed(2) : "—"
  );

  display(
    "current-money",
    Number.isFinite(trade.money) ? trade.money.toFixed(2) : "—"
  );

  display(
    "current-fuel",
    Number.isFinite(trade.fuel) ? trade.fuel.toFixed(1) + " L" : "—"
  );

  display(
    "projected-money",
    Number.isFinite(trade.projectedMoney)
      ? trade.projectedMoney.toFixed(2)
      : "—"
  );

  display(
    "projected-fuel",
    Number.isFinite(trade.projectedFuel)
      ? trade.projectedFuel.toFixed(1) + " L"
      : "—"
  );

  const errorElement = byId("trade-error");

  if (errorElement) {
    if (trade.error) {
      errorElement.textContent = translateText(trade.error);
      errorElement.hidden = false;
    } else if (clearTransactionError) {
      errorElement.textContent = "";
      errorElement.hidden = true;
    }
  }

  const confirmButton = byId("confirm-trade");

  if (confirmButton) {
    confirmButton.disabled = Boolean(trade.error);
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
      errorElement.textContent = translateText(error.message || "Transaction failed.");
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

  const quantityInput = byId("fuel-quantity");
  if (quantityInput && !quantityInput.value) {
    quantityInput.value = "1";
  }

  setTradeType("buy");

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

    events = [];

    updatePanel(saved.flight);
    showScreen("game");

    addEvent(action === "new" ? "Flight started" : "Flight resumed");

    if (window.MapApp) await MapApp.show(saved.flight);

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
    display("message", error.message);
    showScreen("start");
  } finally {
    pending = false;

    const back = byId("back");
    const newButton = byId("new");
    const continueButton = byId("continue");

    if (back) back.disabled = false;
    if (newButton) newButton.disabled = false;
    if (continueButton) continueButton.disabled = !saved;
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
      translateText("3–20 characters · letters, numbers and underscores");
    status.className = "username-status invalid";
    return;
  }

  status.textContent = translateText("Checking…");
  status.className = "username-status";

  try {
    await checkUsername(value);

    if (byId("username").value.trim() === value) {
      status.textContent = translateText("Available");
      status.className = "username-status available";
    }
  } catch (error) {
    if (byId("username").value.trim() !== value) return;

    status.textContent =
      error.status === 409
        ? translateText("Already taken")
        : error.message;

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
    const data = await verifyPlayerKey(key);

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

function showRecoveryKey(username, key) {
  display(
    "recovery-welcome",
    "Welcome, @" + username + ". Your pilot profile is ready."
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
  if (!window.confirm(translateText("Delete the saved flight and start over?"))) return;

  try {
    if (saved?.source === "server" && saved.flight?.id) {
      await deleteFlight(saved.flight.id);
    }
  } catch (error) {
    display("message", error.message);
    return;
  }

  localStorage.removeItem(recentKey);
  localStorage.removeItem(localKey);

  saved = null;

  await showStart();
}

function signOut() {
  if (
    !window.confirm(
      translateText("Sign out? You need the recovery key to load this pilot again.")
    )
  ) {
    return;
  }

  clearAccount();

  localStorage.removeItem(recentKey);
  localStorage.removeItem(localKey);

  saved = null;

  showStart();
}

// EVENT HANDLERS

byId("leaderboards")?.addEventListener("click", openLeaderboard);
byId("leaderboard-refresh")?.addEventListener("click", loadLeaderboard);

byId("play").onclick = showStart;

byId("back").onclick = () => {
  if (!byId("claim").hidden) {
    showStart();
  } else {
    showScreen("home");
  }
};

byId("new").onclick = () => openFlight("new");
byId("continue").onclick = () => openFlight("continue");
byId("start-over").onclick = startOver;
byId("open-claim").onclick = showClaim;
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
  } else {
    showStart();
  }
};

byId("pause").onclick = () => byId("menu").showModal();
byId("resume").onclick = () => byId("menu").close();

byId("open-settings")?.addEventListener("click", openSettings);
byId("pause-settings")?.addEventListener("click", openSettings);
byId("settings-back")?.addEventListener("click", closeSettings);

const languageSelect = byId("language-select");

if (languageSelect) {
  languageSelect.value = currentLanguage;
  document.documentElement.lang = currentLanguage;

  languageSelect.addEventListener("change", () => {
    changeLanguage(languageSelect.value);
  });
}

byId("main-menu").onclick = () => {
  byId("menu").close();
  showScreen("home");
};
byId("view-jobs").onclick = () => {
  if (typeof openFlightDialog === "function") {
    openFlightDialog();
  } else {
    openService("Jobs");
  }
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

// Fuel trading controls.

byId("trade-buy")?.addEventListener("click", () => {
  setTradeType("buy");
});

byId("trade-sell")?.addEventListener("click", () => {
  setTradeType("sell");
});

byId("fuel-quantity")?.addEventListener("input", updateTradePreview);

byId("quantity-minus")?.addEventListener("click", () => {
  const input = byId("fuel-quantity");
  if (!input) return;

  input.value = Math.max(1, Number(input.value || 1) - 1);

  updateTradePreview();
});

byId("quantity-plus")?.addEventListener("click", () => {
  const input = byId("fuel-quantity");
  if (!input) return;

  input.value = Number(input.value || 0) + 1;

  updateTradePreview();
});

byId("confirm-trade")?.addEventListener("click", confirmTrade);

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

// INITIALIZE

document.documentElement.lang = currentLanguage;

if (languageSelect) {
  languageSelect.value = currentLanguage;
}

applyTranslations();

renderEvents();
checkHealth();