"use strict";

(() => {
  const dialog = byId("leaderboard");
  const categories = dialog.querySelectorAll("[data-sort]");
  const list = byId("leaderboard-list");
  const own = byId("leaderboard-own");
  const retry = byId("leaderboard-retry");
  const pagination = byId("leaderboard-pagination");
  const previous = byId("leaderboard-prev");
  const next = byId("leaderboard-next");
  const pageSize = 5;
  let sort = "money";
  let offset = 0;
  let nextOffset = null;
  let pending;

  function rowFor(entry) {
    const row = document.createElement("tr");
    if (entry.rank <= 3) row.classList.add("leaderboard-top-" + entry.rank);
    if (entry.is_current_player) row.classList.add("leaderboard-current");
    const rank = document.createElement("td");
    const badge = document.createElement("span");
    badge.textContent = "#" + format(entry.rank);
    rank.append(badge);
    const pilot = document.createElement("th");
    pilot.scope = "row";
    pilot.textContent = entry.display_name;
    if (entry.is_current_player) {
      const you = document.createElement("small");
      you.textContent = "You";
      pilot.append(you);
    }
    row.append(rank, pilot);
    for (const value of ["$" + formatDetailed(entry.money), format(entry.reputation), format(entry.completed_deliveries)]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    return row;
  }

  async function load() {
    const query = new URLSearchParams({ sort, offset, limit: pageSize }).toString();
    if (pending?.query === query) return;
    pending?.controller.abort();
    const controller = new AbortController();
    const request = { controller, query };
    pending = request;
    list.hidden = retry.hidden = pagination.hidden = true;
    dialog.setAttribute("aria-busy", "true");
    display("leaderboard-status", "Loading leaderboard…");

    try {
      const data = await apiRequest("/api/leaderboard?" + query, {
        signal: controller.signal, cache: "no-store"
      });
      if (pending !== request || !dialog.open) return;

      byId("leaderboard-entries").replaceChildren(...data.entries.map(rowFor));
      own.replaceChildren();
      const outsidePage = data.current_player && !data.entries.some(entry => entry.is_current_player);
      if (outsidePage) {
        const labelRow = document.createElement("tr");
        const label = document.createElement("th");
        label.scope = "rowgroup";
        label.colSpan = 5;
        label.textContent = "Your position";
        labelRow.append(label);
        own.append(labelRow, rowFor(data.current_player));
      }
      own.hidden = !outsidePage;
      list.hidden = !data.entries.length && !outsidePage;
      list.scrollTop = 0;
      display("leaderboard-status", data.entries.length ? "" : offset ?
        "No entries on this page." : "No leaderboard entries yet.");
      nextOffset = data.next_offset;
      previous.disabled = offset === 0;
      next.disabled = nextOffset === null;
      pagination.hidden = previous.disabled && next.disabled;
    } catch (error) {
      if (pending !== request || !dialog.open) return;
      display("leaderboard-status", "Failed to load leaderboard. " + error.message);
      retry.hidden = false;
    } finally {
      if (pending === request) {
        pending = null;
        dialog.removeAttribute("aria-busy");
      }
    }
  }

  for (const button of categories) {
    button.addEventListener("click", () => {
      if (button.dataset.sort === sort) return;
      sort = button.dataset.sort;
      offset = 0;
      for (const option of categories) option.setAttribute("aria-pressed", String(option === button));
      load();
    });
  }
  byId("open-leaderboard").addEventListener("click", () => {
    if (dialog.open) return;
    offset = 0;
    dialog.showModal();
    load();
  });
  dialog.addEventListener("close", () => {
    pending?.controller.abort();
    pending = null;
    dialog.removeAttribute("aria-busy");
  });
  retry.addEventListener("click", load);
  previous.addEventListener("click", () => {
    offset = Math.max(0, offset - pageSize);
    load();
  });
  next.addEventListener("click", () => {
    if (nextOffset === null) return;
    offset = nextOffset;
    load();
  });
})();
