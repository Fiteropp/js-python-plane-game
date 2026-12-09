"use strict";

let historyGame;
let historyVersion;
let historyEntries = new Map();
let historyCursor = 0;
let historyBusy = false;
let historyAttempt = 0;

function renderHistory(list, entries) {
  list.replaceChildren();
  for (const entry of entries) {
    const item = document.createElement("li");
    const changes = Object.entries(entry.changes || {}).map(([name, value]) => name.replaceAll("_", " ") + ": " + value);
    const events = (entry.events || []).map(event => {
      if (["delivery_completed", "delivery_overdue", "delivery_failed"].includes(event.type)) {
        const destination = deliveryAirportLabel(event.destination_name, event.destination);
        const text = deliveryEventText(event, destination) + " · Order #" + event.delivery_id;
        return event.type === "delivery_completed" ? text + " · +$" + formatDetailed(event.paid_money) : text;
      }
      return Object.entries(event).map(([name, value]) => name.replaceAll("_", " ") + ": " + value).join(", ");
    });
    item.textContent = "Minute " + entry.game_time + " · " + entry.type.replaceAll("_", " ") + " · " + [...changes, ...events].join(" · ");
    list.append(item);
  }
}

async function fetchHistory(gameId, after) {
  const data = await apiRequest("/api/v1/games/" + encodeURIComponent(gameId) + "/history?after_version=" + after);
  if (!Array.isArray(data.receipts) || !data.receipts.every(entry =>
    Number.isInteger(entry.state_version) && Number.isFinite(entry.game_time) && typeof entry.type === "string") ||
    !(data.next_after_version === null || Number.isInteger(data.next_after_version) && data.next_after_version > after)) {
    throw new Error("Invalid history response.");
  }
  return data;
}

async function loadHistory() {
  if (historyBusy || historyCursor === null) return;
  historyBusy = true;
  const attempt = ++historyAttempt;
  display("history-status", "Loading history…");
  byId("history-more").hidden = true;
  byId("history-retry").hidden = true;
  try {
    const data = await fetchHistory(historyGame, historyCursor);
    if (attempt !== historyAttempt) return;
    for (const entry of data.receipts) historyEntries.set(entry.state_version, entry);
    historyCursor = data.next_after_version;
    renderHistory(byId("history-entries"), [...historyEntries.values()].sort((a, b) => a.state_version - b.state_version));
    display("history-status", historyEntries.size ? "" : "No confirmed actions yet.");
    byId("history-more").hidden = historyCursor === null;
  } catch (error) {
    if (attempt !== historyAttempt) return;
    display("history-status", error.message);
    byId("history-retry").hidden = false;
  } finally {
    if (attempt === historyAttempt) historyBusy = false;
  }
}

function openHistory() {
  const dialog = byId("history");
  if (!dialog) return;
  if (!dialog.open) dialog.showModal();
  if (!historyEntries.size && historyCursor !== null) loadHistory();
}

document.addEventListener("game-state", event => {
  const flight = event.detail;
  if (historyGame !== flight.id || historyVersion !== flight.state_version) {
    historyAttempt++;
    historyBusy = false;
    historyEntries.clear();
    historyCursor = 0;
    byId("history-entries")?.replaceChildren();
    historyGame = flight.id;
    historyVersion = flight.state_version;
    if (byId("history")?.open) loadHistory();
  }
  if (["won", "lost"].includes(flight.status)) {
    display("result-title", flight.status === "won" ? "Game won" : "Game over");
    if (!byId("game-result").open) byId("game-result").showModal();
  } else if (byId("game-result").open) byId("game-result").close();
});

byId("result-log")?.addEventListener("click", openHistory);
byId("open-log")?.addEventListener("click", openHistory);
byId("history-more")?.addEventListener("click", loadHistory);
byId("history-retry")?.addEventListener("click", loadHistory);
