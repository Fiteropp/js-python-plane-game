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

  const money = value => "$" + formatDetailed(value);
  const statText = stat => {
    const formatStat = stat.unit === "L/km" ? value => Number(value).toFixed(4) : formatDetailed;
    return stat.label + " · " + formatStat(stat.current) +
      (stat.next == null ? "" : " → " + formatStat(stat.next)) + " " + stat.unit;
  };
  const selected = () => catalog?.upgrades.find(upgrade => upgrade.code === selection.value);

  function renderSelection() {
    const upgrade = selected();
    const confirmation = byId("upgrade-confirmation");
    confirmation.hidden = true;
    byId("upgrade-catalog").hidden = !upgrade;
    if (!upgrade) return;
    display("upgrade-description", upgrade.description);
    display("upgrade-level", "Level " + upgrade.level + " / " + upgrade.max_level +
      (upgrade.price == null ? "" : " · " + money(upgrade.price)));
    byId("upgrade-stats").replaceChildren(...upgrade.stats.map(stat => {
      const row = document.createElement("li");
      row.textContent = statText(stat);
      return row;
    }));
    display("upgrade-restriction", upgrade.reason || "");
    review.disabled = !upgrade.can_purchase || loading || purchasing;
  }

  async function load(message = "") {
    if (loading) return;
    loading = true;
    retry.hidden = true;
    const previous = selection.value;
    byId("upgrade-catalog").hidden = true;
    display("upgrade-status", "Loading aircraft upgrades…");
    try {
      catalog = await apiRequest("/api/v1/games/" + encodeURIComponent(saved.flight.id) + "/upgrades",
        { cache: "no-store" });
      selection.replaceChildren(...catalog.upgrades.map(upgrade => new Option(upgrade.name, upgrade.code)));
      if (catalog.upgrades.some(upgrade => upgrade.code === previous)) selection.value = previous;
      display("upgrade-aircraft", catalog.aircraft_name);
      display("upgrade-balance", money(catalog.balance));
      display("upgrade-slots", catalog.used_slots + " / " + catalog.upgrade_slots + " slots occupied");
      display("upgrade-status", message || (catalog.upgrades.length ? "" : "No upgrades available."));
    } catch (error) {
      catalog = null;
      display("upgrade-status", error.message);
      retry.hidden = false;
    } finally {
      loading = false;
      renderSelection();
    }
  }

  byId("open-aircraft-upgrades").onclick = () => {
    if (!saved || dialog.open || loading) return;
    catalog = null;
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
  selection.onchange = renderSelection;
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
  byId("upgrade-cancel").onclick = () => { renderSelection(); review.focus(); };
  dialog.addEventListener("cancel", event => { if (purchasing) event.preventDefault(); });
  confirm.onclick = async () => {
    const upgrade = selected();
    if (!upgrade?.can_purchase || purchasing) return;
    const quoteKey = [saved.flight.id, catalog.plane_id, upgrade.code, catalog.state_version].join(":");
    if (pending?.key !== quoteKey) pending = { key: quoteKey, id: newId() };
    purchasing = true;
    for (const control of [confirm, close, review, selection, byId("upgrade-cancel")]) control.disabled = true;
    try {
      const { saved: next, result } = await sendCommand(saved.flight, "buy_upgrade",
        { plane_id: catalog.plane_id, upgrade_code: upgrade.code }, catalog.state_version, pending.id);
      pending = null;
      saved = next;
      updatePanel(next.flight);
      window.MapApp?.setFlight(next.flight);
      showAircraftStats();
      addEvent(result.name + " · Level " + result.level, "−" + money(result.cost));
      await Promise.all([loadRoutes(), load("Upgrade installed.")]);
    } catch (error) {
      if (error.status && error.status < 500) pending = null;
      if (error.status === 409) await load(error.message);
      else display("upgrade-status", error.message);
    } finally {
      purchasing = false;
      for (const control of [confirm, close, selection, byId("upgrade-cancel")]) control.disabled = false;
      review.disabled = !selected()?.can_purchase;
    }
  };
})();
