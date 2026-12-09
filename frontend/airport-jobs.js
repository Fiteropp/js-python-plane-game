"use strict";

(() => {
  const dialog = byId("airport-jobs");
  const list = byId("jobs-list");
  const refresh = byId("jobs-refresh");
  const accept = byId("jobs-accept");
  const close = dialog.querySelector(".jobs-close");
  let board;
  let selectedId;
  let loading = false;
  let accepting = false;
  let loadError = "";
  let acceptError = "";
  let pendingCommand;

  // Called when the pilot signs out or starts over: the board, the selected
  // offer and the pending accept command all belong to the previous flight.
  window.resetJobsBoard = function resetJobsBoard() {
    board = undefined;
    selectedId = undefined;
    loading = false;
    accepting = false;
    loadError = "";
    acceptError = "";
    pendingCommand = undefined;
  };

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function describe(offer) {
    return {
      title: (offer.cargo[0]?.name || "Cargo") + " delivery",
      route: (offer.origin_name || offer.origin) + " → " + (offer.destination_name || offer.destination),
      distance: offer.distance_km == null ? "" : format(offer.distance_km) + " km",
      items: offer.cargo.reduce((total, item) => total + item.quantity, 0),
      slots: offer.cargo.reduce((total, item) => total + item.quantity * item.cargo_size, 0),
      reward: "$" + formatDetailed(offer.reward_money),
      deadline: duration(offer.time_limit)
    };
  }

  function duration(minutes) {
    const hours = Math.floor(minutes / 60);
    return hours ? hours + "h " + String(minutes % 60).padStart(2, "0") + "m" : minutes + " min";
  }

  function pill(text, tone = "") {
    return element("span", text, "jobs-pill" + (tone ? " jobs-" + tone : ""));
  }

  function itemCount(count, noun) {
    return format(count) + " " + noun + (count === 1 ? "" : "s");
  }

  function drawDetail(offer) {
    byId("jobs-placeholder").hidden = Boolean(offer);
    byId("jobs-detail-body").hidden = !offer;
    if (!offer) return;

    const job = describe(offer);
    const used = board.cargo_occupied ?? board.cargo_capacity - board.cargo_available;
    const after = used + job.slots;
    const free = board.cargo_capacity - after;
    const reason = !job.items ? "This offer has no cargo manifest."
      : free < 0 ? "Your aircraft does not have enough cargo space."
      : saved.flight.status !== "active" || saved.flight.aircraft_condition <= 0
        ? "Your aircraft is unavailable." : "";
    display("jobs-detail-title", job.title);
    display("jobs-detail-route", job.route);
    byId("jobs-detail-tags").replaceChildren(
      pill({ easy: "Easy", medium: "Standard", hard: "Hard" }[offer.difficulty] || offer.difficulty, "blue"),
      ...(job.distance ? [pill(job.distance, "outline")] : [])
    );
    byId("jobs-detail-metrics").replaceChildren(
      pill(job.reward, "green"), pill(itemCount(job.slots, "slot"), "blue"),
      pill(formatDetailed(offer.total_weight_kg) + " kg"), pill(job.deadline, "orange")
    );
    byId("jobs-detail-metrics").firstElementChild.title =
      itemCount(offer.reward_reputation, "reputation point");
    display("jobs-item-count", itemCount(job.items, "item"));
    byId("jobs-cargo-items").replaceChildren(...offer.cargo.map(item => {
      const row = element("li");
      row.append(
        element("span", "", "jobs-icon"),
        element("strong", item.name + " × " + item.quantity),
        pill(formatDetailed(item.weight_kg * item.quantity) + " kg"),
        pill(itemCount(item.cargo_size * item.quantity, "slot"), "blue")
      );
      return row;
    }));
    display("jobs-cargo-after", format(after) + " / " + itemCount(board.cargo_capacity, "slot"));
    const meter = byId("jobs-cargo-meter");
    const segments = Math.min(32, board.cargo_capacity);
    meter.style.setProperty("--segments", Math.max(1, segments));
    meter.replaceChildren(...Array.from({ length: segments }, (_, index) => {
      const slot = index * board.cargo_capacity / segments;
      return element("span", "", slot < used ? "onboard" : slot < after ? "required" : "");
    }));
    display("jobs-cargo-hint", format(used) + " onboard + " + format(job.slots) + " required · " +
      itemCount(Math.abs(free), "slot") + (free < 0 ? " over capacity" : " free"));
    display("jobs-accept-reason", reason || acceptError);
    accept.disabled = loading || accepting || Boolean(loadError || reason);
    accept.textContent = accepting ? "Accepting…" : "Accept Job";
  }

  function render() {
    const offers = board?.offers || [];
    refresh.disabled = loading || accepting || saved?.source !== "server";
    close.disabled = accepting;
    list.setAttribute("aria-busy", String(loading));
    display("jobs-status", loading ? "Loading delivery offers…" :
      loadError || (offers.length ? "" : "No delivery jobs are available at this airport."));
    const expires = offers.length ? Math.min(...offers.map(offer => offer.expires_at_game_time)) : null;
    const timeToRefresh = expires == null ? "" : duration(Math.max(0, expires - board.game_time));
    display("jobs-airport", board ? board.airport.name + " (" + board.airport.ident + ")" +
      (timeToRefresh ? " · offers refresh in " + timeToRefresh : "") : "");
    display("jobs-hold", board ? "Cargo " + format(board.cargo_occupied ?? board.cargo_capacity - board.cargo_available) +
      " / " + format(board.cargo_capacity) : "");
    display("jobs-count", board ? itemCount(offers.length, "offer") : "");
    display("jobs-refresh-note", timeToRefresh ? "New offers in " + timeToRefresh : "");
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.offerId : null;
    list.replaceChildren(...offers.map(offer => {
      const job = describe(offer);
      const row = element("li");
      const button = element("button", "", "jobs-offer");
      const selected = offer.id === selectedId;
      button.type = "button";
      button.dataset.offerId = offer.id;
      button.setAttribute("aria-pressed", String(selected));
      button.disabled = accepting;
      button.addEventListener("click", () => {
        selectedId = offer.id;
        acceptError = "";
        render();
      });
      const icon = element("span", "", "jobs-icon jobs-icon-" + offer.difficulty);
      icon.setAttribute("aria-hidden", "true");
      const summary = element("span", "", "jobs-offer-summary");
      const tags = element("span", "", "jobs-pills");
      tags.append(pill(job.reward, "green"), pill(itemCount(job.slots, "slot"), "blue"), pill(job.deadline));
      summary.append(element("strong", job.title),
        element("span", [job.route, job.distance, itemCount(job.items, "item")].filter(Boolean).join(" · ")), tags);
      button.append(icon, summary);
      if (selected) button.append(pill("Selected", "blue jobs-selected"));
      row.append(button);
      return row;
    }));
    if (focused) Array.from(list.querySelectorAll("button")).find(button => button.dataset.offerId === focused)?.focus();
    drawDetail(offers.find(offer => offer.id === selectedId));
  }

  async function loadOffers({ afterAccept = false } = {}) {
    if (loading || (accepting && !afterAccept)) return;
    if (saved?.source !== "server") {
      loadError = "Delivery jobs require a server flight.";
      render();
      return;
    }
    loading = true;
    loadError = "";
    acceptError = "";
    render();
    const flight = saved.flight;
    try {
      board = await apiRequest("/api/v1/games/" + encodeURIComponent(flight.id) + "/deliveries", { cache: "no-store" });
      if (!board.offers.some(offer => offer.id === selectedId)) selectedId = board.offers[0]?.id;
      updateJobsStatus({ delivery_offer_count: board.offers.length });
    } catch (error) {
      loadError = "Could not load delivery offers. " + error.message;
    } finally {
      loading = false;
      render();
    }
  }

  byId("view-jobs").addEventListener("click", () => {
    if (!saved || dialog.open || loading) return;
    board = null;
    selectedId = null;
    dialog.showModal();
    loadOffers();
  });
  refresh.addEventListener("click", loadOffers);
  dialog.addEventListener("cancel", event => {
    if (accepting) event.preventDefault();
  });
  accept.addEventListener("click", async () => {
    if (accept.disabled || accepting || !selectedId) return;
    const flight = saved.flight;
    if (pendingCommand?.offer !== selectedId || pendingCommand.game !== flight.id ||
        pendingCommand.version !== board.state_version) {
      pendingCommand = { offer: selectedId, game: flight.id, version: board.state_version, id: newId() };
    }
    accepting = true;
    acceptError = "";
    render();
    try {
      const { saved: next } = await sendCommand(flight, "accept_delivery", { delivery_id: selectedId },
        pendingCommand.version, pendingCommand.id);
      pendingCommand = null;
      saved = next;
      updatePanel(next.flight);
      window.MapApp?.setFlight(next.flight);
      await Promise.all([loadRoutes(), loadOffers({ afterAccept: true })]);
    } catch (error) {
      if (error.status && error.status < 500) pendingCommand = null;
      if (error.status === 409) {
        accepting = false;
        await loadOffers();
      }
      acceptError = error.message;
      if (!selectedId) loadError ||= acceptError;
    } finally {
      accepting = false;
      render();
    }
  });
})();
