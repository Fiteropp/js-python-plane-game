"use strict";

(() => {
  const dialog = byId("aircraft-upgrade-shop");
  const selection = byId("upgrade-selection");
  const review = byId("upgrade-review");
  const confirm = byId("upgrade-confirm");
  const close = dialog.querySelector("[data-close]");
  const retry = byId("upgrade-retry");
  let catalog;
  let loading = false;
  let purchasing = false;
  let pending;
  let activeCode;

  const money = value => "$" + formatDetailed(value);
  const formatStat = stat => stat.unit === "L/km"
    ? value => Number(value).toFixed(4)
    : formatDetailed;
  const statText = stat => stat.label + " · " + formatStat(stat)(stat.current) +
    (stat.next == null ? "" : " → " + formatStat(stat)(stat.next)) + " " + stat.unit;
  const selected = () => catalog?.upgrades.find(upgrade => upgrade.code === activeCode);

  function levelText(upgrade) {
    const level = "Level " + upgrade.level + " / " + upgrade.max_level;
    if (upgrade.price != null) return level + " · " + money(upgrade.price);
    if (upgrade.level >= upgrade.max_level) return level + " · Maxed out";
    return level;
  }

  function renderList() {
    const rows = (catalog?.upgrades || []).map(upgrade => {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.code = upgrade.code;
      button.setAttribute("aria-pressed", String(upgrade.code === activeCode));

      const icon = document.createElement("span");
      icon.className = "jobs-icon upgrade-row-icon";
      icon.setAttribute("aria-hidden", "true");

      const text = document.createElement("span");
      text.className = "upgrade-row-text";
      const name = document.createElement("strong");
      name.textContent = upgrade.name;
      const meta = document.createElement("span");
      meta.textContent = "Level " + upgrade.level + " / " + upgrade.max_level;
      text.append(name, meta);

      const price = document.createElement("span");
      price.className = "jobs-pill upgrade-row-price";
      price.textContent = upgrade.price != null ? money(upgrade.price) : "Max";
      price.classList.toggle("is-muted", upgrade.price == null);

      button.append(icon, text, price);
      button.addEventListener("click", () => select(upgrade.code));
      row.append(button);
      return row;
    });
    selection.replaceChildren(...rows);
    const active = selection.querySelector('[aria-pressed="true"]');
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  function renderDetail() {
    const upgrade = selected();
    const confirmation = byId("upgrade-confirmation");
    confirmation.hidden = true;
    byId("upgrade-catalog").hidden = !upgrade;
    if (!upgrade) {
      for (const id of ["upgrade-name", "upgrade-level", "upgrade-description", "upgrade-restriction"]) {
        display(id, "");
      }
      byId("upgrade-stats").replaceChildren();
      return;
    }
    display("upgrade-name", upgrade.name);
    display("upgrade-level", levelText(upgrade));
    display("upgrade-description", upgrade.description || "");
    byId("upgrade-stats").replaceChildren(...upgrade.stats.map(stat => {
      const chip = document.createElement("div");
      chip.className = "upgrade-stat";
      const label = document.createElement("span");
      label.className = "upgrade-stat-label";
      label.textContent = stat.label;
      const value = document.createElement("strong");
      value.className = "upgrade-stat-value";
      const fmt = formatStat(stat);
      value.textContent = fmt(stat.current) + (stat.next == null ? "" : " → " + fmt(stat.next));
      const unit = document.createElement("small");
      unit.className = "upgrade-stat-unit";
      unit.textContent = stat.unit;
      chip.append(label, value, unit);
      return chip;
    }));
    const restriction = byId("upgrade-restriction");
    restriction.textContent = upgrade.can_purchase ? "" : upgrade.reason || "";
    restriction.classList.toggle("is-restricted", !upgrade.can_purchase && Boolean(upgrade.reason));
    review.disabled = !upgrade.can_purchase || loading || purchasing;
    review.textContent = upgrade.level >= upgrade.max_level ? "Max level reached" : "Review purchase";
  }

  function select(code) {
    activeCode = code;
    for (const button of selection.querySelectorAll("button[data-code]")) {
      button.setAttribute("aria-pressed", String(button.dataset.code === code));
    }
    renderDetail();
  }

  async function load(message = "") {
    if (loading) return;
    loading = true;
    retry.hidden = true;
    const previous = activeCode;
    byId("upgrade-catalog").hidden = true;
    display("upgrade-status", "Loading aircraft upgrades…");
    try {
      catalog = await apiRequest("/api/v1/games/" + encodeURIComponent(saved.flight.id) + "/upgrades",
        { cache: "no-store" });
      display("upgrade-aircraft", catalog.aircraft_name);
      display("upgrade-balance", money(catalog.balance));
      display("upgrade-slots", catalog.used_slots + " / " + catalog.upgrade_slots + " slots");
      display("upgrade-status", message || (catalog.upgrades.length ? "" : "No upgrades available."));
      activeCode = catalog.upgrades.some(upgrade => upgrade.code === previous)
        ? previous
        : catalog.upgrades[0]?.code;
      renderList();
    } catch (error) {
      catalog = null;
      display("upgrade-status", error.message);
      retry.hidden = false;
    } finally {
      loading = false;
      renderDetail();
    }
  }

  byId("open-aircraft-upgrades").onclick = () => {
    if (!saved || dialog.open || loading) return;
    catalog = null;
    activeCode = undefined;
    selection.replaceChildren();
    for (const id of ["upgrade-aircraft", "upgrade-balance", "upgrade-slots"]) display(id, "");
    retry.hidden = true;
    byId("upgrade-catalog").hidden = true;
    dialog.showModal();
    if (saved.source !== "server") {
      display("upgrade-status", "Aircraft upgrades require a saved server game.");
      return;
    }
    load();
  };
  retry.onclick = () => load();
  review.onclick = () => {
    const upgrade = selected();
    if (!upgrade?.can_purchase || purchasing) return;
    display("upgrade-purchase-summary", upgrade.name + " · Level " + upgrade.level + " → " + (upgrade.level + 1) +
      "\n" + upgrade.stats.map(statText).join("\n") + "\nTotal " + money(upgrade.price) +
      " · Balance after purchase " + money(upgrade.balance_after));
    byId("upgrade-confirmation").hidden = false;
    confirm.focus();
  };
  byId("upgrade-cancel").onclick = () => { renderDetail(); review.focus(); };
  dialog.addEventListener("cancel", event => { if (purchasing) event.preventDefault(); });
  confirm.onclick = async () => {
    const upgrade = selected();
    if (!upgrade?.can_purchase || purchasing) return;
    const quoteKey = [saved.flight.id, catalog.plane_id, upgrade.code, catalog.state_version].join(":");
    if (pending?.key !== quoteKey) pending = { key: quoteKey, id: newId() };
    purchasing = true;
    for (const control of [confirm, close, review, byId("upgrade-cancel"), ...selection.querySelectorAll("button")]) {
      control.disabled = true;
    }
    try {
      const { saved: next, result } = await sendCommand(saved.flight, "buy_upgrade",
        { plane_id: catalog.plane_id, upgrade_code: upgrade.code }, catalog.state_version, pending.id);
      pending = null;
      saved = next;
      updatePanel(next.flight);
      window.MapApp?.setFlight(next.flight);
      showAircraftStats();
      addEvent(result.name + " · Level " + result.level, "−" + money(result.cost));
      activeCode = upgrade.code;
      await Promise.all([loadRoutes(), load("Upgrade installed.")]);
    } catch (error) {
      if (error.status && error.status < 500) pending = null;
      if (error.status === 409) await load(error.message);
      else display("upgrade-status", error.message);
    } finally {
      purchasing = false;
      for (const control of [confirm, close, byId("upgrade-cancel"), ...selection.querySelectorAll("button")]) {
        control.disabled = false;
      }
      review.disabled = !selected()?.can_purchase;
    }
  };
})();
