"use strict";

// Settings screen and pilot profile.
//
// The recovery key cannot be *recovered* once lost (the server only keeps a
// hash), so the only key operation offered here is generating a fresh one while
// the pilot is still signed in. All API access goes through the helpers in
// game-data.js so the bearer key and session bookkeeping stay in one place.

const PREFS_KEY = "plane-survival.prefs.v1";
const APP_VERSION = "1.0.0";
const prefs = {
  reducedMotion: false
};
let pilotBusy = false;

/* ------------------------------------------------------------------ */
/* Preferences                                                         */
/* ------------------------------------------------------------------ */

function readPrefs() {
  const stored = read(PREFS_KEY);
  return {
    reducedMotion: Boolean(stored?.reducedMotion)
  };
}

function savePrefs() {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  document.documentElement.classList.toggle("reduce-motion", prefs.reducedMotion);
}

function applyPrefs() {
  const stored = readPrefs();
  prefs.reducedMotion = stored.reducedMotion;
  document.documentElement.classList.toggle("reduce-motion", prefs.reducedMotion);

  const reduceToggle = byId("pref-reduced-motion");
  if (reduceToggle) reduceToggle.checked = prefs.reducedMotion;
}

byId("pref-reduced-motion")?.addEventListener("change", event => {
  prefs.reducedMotion = event.target.checked;
  savePrefs();
});

/* ------------------------------------------------------------------ */
/* About                                                               */
/* ------------------------------------------------------------------ */

function showSettings() {
  renderPilot();
  display("regenerate-status", "");
  display("settings-version", "Version " + APP_VERSION);

  const reset = byId("settings-reset");
  if (reset) reset.disabled = !saved;

  applyPrefs();
  showScreen("settings");
}

byId("settings-pilot-open")?.addEventListener("click", () => openSubScreen("pilot"));

byId("settings-reset")?.addEventListener("click", async () => {
  const reset = byId("settings-reset");
  if (!reset || reset.disabled) return;
  reset.disabled = true;
  try {
    await startOver();
  } finally {
    if (!byId("settings").hidden) reset.disabled = !saved;
  }
});

/* ------------------------------------------------------------------ */
/* Recovery key                                                        */
/* ------------------------------------------------------------------ */

async function regenerateKey() {
  const account = readAccount();
  if (!account || pilotBusy) return;

  if (!window.confirm(
    "Generate a new recovery key?\n\nThe current key will stop working immediately. " +
    "You will only see the new key once."
  )) return;

  const button = byId("regenerate-key");
  const status = byId("regenerate-status");
  pilotBusy = true;
  if (button) button.disabled = true;
  if (status) {
    status.textContent = "Generating…";
    status.className = "claim-hint";
  }

  try {
    const data = await apiRequest("/api/account/rotate_key", { method: "POST" });
    if (!data?.plain_key) throw new Error("The server did not return a new key.");

    // Keep the pilot signed in on this device with the fresh key.
    saveAccount(data.username, data.plain_key);
    beginSession();
    renderPilot();
    display("pilot-key-rotated", "Generated just now");

    pendingNewFlight = false;
    showRecoveryKey(
      data.username,
      data.plain_key,
      "Your new recovery key replaces the previous one."
    );
    if (status) status.textContent = "";
  } catch (error) {
    if (status) {
      status.textContent = error.message;
      status.className = "claim-hint invalid";
    }
  } finally {
    pilotBusy = false;
    if (button) button.disabled = false;
  }
}

byId("regenerate-key")?.addEventListener("click", regenerateKey);

/* ------------------------------------------------------------------ */
/* Pilot profile                                                       */
/* ------------------------------------------------------------------ */

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function pilotStat(label, value, tone = "") {
  const item = document.createElement("div");
  item.className = "pilot-stat" + (tone ? " " + tone : "");
  const labelEl = document.createElement("span");
  labelEl.textContent = label;
  const valueEl = document.createElement("strong");
  valueEl.textContent = value;
  item.append(valueEl, labelEl);
  return item;
}

function renderPilotStats(stats = {}) {
  const grid = byId("pilot-stats");
  if (!grid) return;
  grid.replaceChildren(
    pilotStat("Flights", format(stats.games || 0)),
    pilotStat("Won", format(stats.games_won || 0), "tone-green"),
    pilotStat("Lost", format(stats.games_lost || 0), "tone-red"),
    pilotStat("Best reputation", format(stats.best_reputation || 0)),
    pilotStat("Distance", format(stats.total_distance_km || 0) + " km"),
    pilotStat("Income", "$" + format(stats.total_income || 0))
  );
}

async function openPilotProfile(fromNav = false) {
  const account = readAccount();
  if (!account) {
    if (!fromNav) showInfo("Pilot profile", "Claim a username first to view your pilot profile.");
    else {
      renderPilot();
      showScreen("pilot");
      display("pilot-card-name", "Not signed in");
      display("pilot-card-handle", "@—");
      display("pilot-card-status", "Guest");
      display("pilot-message", "Claim a username from the start screen to view your pilot profile.");
      if (byId("pilot-content")) byId("pilot-content").hidden = true;
      if (byId("pilot-loading")) byId("pilot-loading").hidden = true;
      if (byId("pilot-stats")) byId("pilot-stats").replaceChildren();
    }
    return;
  }

  if (!fromNav) openSubScreen("pilot");
  else showScreen("pilot");
  renderPilot();
  display("pilot-card-name", account.username);
  display("pilot-card-handle", "@" + account.username);
  display("pilot-card-status", "Pilot");
  display("pilot-message", "");

  const loading = byId("pilot-loading");
  const content = byId("pilot-content");
  if (loading) loading.hidden = false;
  if (content) content.hidden = true;

  try {
    const profile = await apiRequest("/api/account/me");
    if (readAccount()?.playerKey !== account.playerKey) return;

    display("pilot-card-name", profile.display_name || profile.username);
    display("pilot-card-handle", "@" + profile.username);
    display(
      "pilot-card-status",
      profile.is_local ? "Local" : "Pilot"
    );
    renderPilotStats(profile.stats);
    display("pilot-username", profile.username);
    display("pilot-created", formatDate(profile.created_at));
    display("pilot-last-login", formatDate(profile.last_login_at));
    display(
      "pilot-key-rotated",
      profile.key_rotated_at ? "Changed " + formatDate(profile.key_rotated_at) : "Original key"
    );
    if (content) content.hidden = false;
  } catch (error) {
    display("pilot-message", error.message);
    if (error.status === 401) {
      const grid = byId("pilot-stats");
      if (grid) grid.replaceChildren();
      if (content) content.hidden = true;
    }
  } finally {
    if (loading) loading.hidden = true;
  }
}

byId("open-pilot")?.addEventListener("click", openPilotProfile);

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

applyPrefs();
