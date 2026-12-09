"use strict";

let destinations = [];
let routeVersion;
let pendingFlyCommand = null;
let loadingRoutes = 0;
let requestedDestination = null;
let departing = false;

// Forget everything tied to the previous pilot/game so a re-login cannot reuse
// a pending command or route selection from another flight.
function resetFlightPlanning() {
  destinations = [];
  routeVersion = undefined;
  pendingFlyCommand = null;
  loadingRoutes++;
  requestedDestination = null;
  departing = false;
  const select = byId("destination");
  if (select) {
    select.replaceChildren(new Option("Select destination", ""));
    select.disabled = true;
  }
  const fly = byId("fly");
  if (fly) fly.disabled = true;
  const details = byId("route-details");
  if (details) details.textContent = "";
  window.MapApp?.clearRoute?.();
}

async function airportCatalog() {
  if (window.MapApp?.getAirports().length) return MapApp.getAirports();
  const response = await fetch("/api/v1/airports");
  if (!response.ok) throw new Error("Airport database is unavailable. Please retry.");
  const data = await response.json();
  return data.airports || [];
}

function isActiveAirport(airport) {
  if (airport.is_active != null) return Boolean(Number(airport.is_active));
  return airport.active == null || Boolean(airport.active);
}

function distanceKm(from, to) {
  if (window.MapApp) {
    return MapApp.haversineDistance(from.latitude_deg, from.longitude_deg, to.latitude_deg, to.longitude_deg);
  }
  const rad = Math.PI / 180;
  const h = Math.sin((to.latitude_deg - from.latitude_deg) * rad / 2) ** 2 +
    Math.cos(from.latitude_deg * rad) * Math.cos(to.latitude_deg * rad) *
    Math.sin((to.longitude_deg - from.longitude_deg) * rad / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 100) / 100;
}

function burnRate(flight) {
  const baseRate = Number(flight.fuel_burn_per_km) > 0 ? Number(flight.fuel_burn_per_km) : 0.1;
  return baseRate * (Number(flight.aircraft_condition) < 50 ? 1.25 : 1);
}

function fullRangeKm(flight) {
  const capacity = Number(flight.fuel_capacity) || 0;
  return Math.min(800, Math.max(0, (capacity - 5) / burnRate(flight)));
}

function buildRoute(origin, destination, flight) {
  const km = distanceKm(origin, destination);
  const burn = burnRate(flight);
  const blocked = [];
  if (km > 800) blocked.push("OUT_OF_RANGE");
  const speed = Number(flight.speed_kmh) > 0 ? Number(flight.speed_kmh) : 220;
  const effectiveSpeed = speed * (Number(flight.aircraft_condition) < 50 ? 0.8 : 1);
  // Durability upgrades reduce wear; keep this in step with the server estimate.
  const wearFactor = 1 - Math.max(0, Number(flight.wear_reduction_pct) || 0) / 100;
  return {
    destination_ident: destination.ident,
    name: destination.name,
    iata_code: destination.iata_code,
    distance_km: km,
    fuel_required: Math.ceil((5 + km * burn) * 100) / 100,
    condition_loss: Math.ceil((1 + km / 200) * wearFactor * 100 - 1e-10) / 100,
    flight_minutes: Math.ceil(30 + 60 * km / effectiveSpeed),
    blocked_by: blocked
  };
}

async function localRoutes(flight) {
  const airports = await airportCatalog();
  const origin = airports.find(airport => airport.ident === flight.location.ident);
  if (!origin) throw new Error("Current airport is missing from the airport database.");
  const fuel = Number(flight.fuel) || 0;
  return airports
    .filter(airport => airport.ident !== origin.ident && isActiveAirport(airport))
    .map(airport => buildRoute(origin, airport, flight))
    .filter(route => route.distance_km <= 800 && route.fuel_required <= fuel)
    .sort((a, b) => a.distance_km - b.distance_km);
}

function restrictions(route) {
  const reasons = [];
  if (!saved) return ["No active flight"];
  if (saved.flight.status !== "active") reasons.push("Game has ended");
  if (Number(saved.flight.aircraft_condition) <= 0) reasons.push("Aircraft destroyed");
  if (route.blocked_by.includes("OUT_OF_RANGE")) {
    reasons.push("Too far to fly direct (800 km maximum).");
  }
  if (route.blocked_by.includes("AIRPORT_LOCKED")) {
    let reason = route.lock_reason || "Airport restricted";
    if (route.locked_until_game_time != null) reason += " until game minute " + route.locked_until_game_time;
    reasons.push(reason);
  }
  if (route.blocked_by.includes("AIRPORT_UNAVAILABLE")) reasons.push("Airport is closed to flights");
  if (route.blocked_by.includes("GAME_FINISHED")) reasons.push("Game has ended");
  if (route.blocked_by.includes("AIRCRAFT_DESTROYED")) reasons.push("Aircraft destroyed");
  if (route.blocked_by.includes("INSUFFICIENT_FUEL") || Number(route.fuel_required) > Number(saved.flight.fuel)) {
    reasons.push("Needs " + formatDetailed(route.fuel_required) + " L; only " + formatDetailed(saved.flight.fuel) + " L available");
  }
  for (const code of route.blocked_by) {
    if (!["OUT_OF_RANGE", "AIRPORT_LOCKED", "INSUFFICIENT_FUEL", "AIRPORT_UNAVAILABLE", "GAME_FINISHED", "AIRCRAFT_DESTROYED"].includes(code)) {
      reasons.push("Unavailable: " + code);
    }
  }
  return reasons;
}

function viaRoute(origin, destination, maxLegKm) {
  if (!(maxLegKm > 0)) return null;
  const airports = window.MapApp?.getAirports() || [];
  const code = ident => window.MapApp?.airportCode(ident) || ident;
  let current = origin;
  let remaining = distanceKm(current, destination);
  let total = 0;
  const visited = new Set([origin.ident]);
  const codes = [code(origin.ident)];

  for (let hop = 0; hop < 12; hop += 1) {
    if (remaining <= maxLegKm) {
      total += remaining;
      codes.push(code(destination.ident));
      return {
        distance_km: Math.round(total * 100) / 100,
        stops: codes.slice(1, -1),
        codes
      };
    }

    let best = null;
    for (const airport of airports) {
      if (!isActiveAirport(airport) || window.MapApp?.isAirportLocked(airport.ident) ||
          visited.has(airport.ident) || airport.ident === destination.ident) continue;
      const leg = distanceKm(current, airport);
      if (leg > maxLegKm) continue;
      const rest = distanceKm(airport, destination);
      if (rest >= remaining) continue;
      const score = rest + leg * 0.1;
      if (!best || score < best.score) best = { airport, leg, rest, score };
    }

    if (!best) return null;
    total += best.leg;
    current = best.airport;
    remaining = best.rest;
    visited.add(current.ident);
    codes.push(code(current.ident));
  }
  return null;
}

function airportFlightInfo(ident) {
  if (!saved) return null;
  const flight = saved.flight;
  const map = window.MapApp;
  const origin = map?.getAirport(flight.location.ident);
  const destination = map?.getAirport(ident);
  if (!origin || !destination) return null;

  const route = destinations.find(option => option.destination_ident === ident) ||
    buildRoute(origin, destination, flight);
  const fuel = Number(flight.fuel) || 0;
  const fullRange = fullRangeKm(flight);
  const currentCode = map.airportCode(flight.location.ident);
  const tooFar = route.distance_km > fullRange;

  let flyable = restrictions(route).length === 0;
  if (!isActiveAirport(destination) || map.isAirportLocked(ident)) flyable = false;

  let note = "";
  if (ident === flight.location.ident) {
    flyable = false;
    note = "You are here.";
  } else if (flight.status !== "active") {
    flyable = false;
    note = "This flight has ended.";
  } else if (Number(flight.aircraft_condition) <= 0) {
    flyable = false;
    note = "The aircraft cannot fly.";
  } else if (!isActiveAirport(destination)) {
    flyable = false;
    note = "This airport is closed to flights.";
  } else if (map.isAirportLocked(ident)) {
    flyable = false;
    note = "This airport is locked for now.";
  } else if (tooFar) {
    flyable = false;
    note = "Beyond the aircraft's direct range (" + format(fullRange) + " km).";
  } else if (route.fuel_required > fuel) {
    flyable = false;
    note = "Needs " + formatDetailed(route.fuel_required) + " L — refuel at " + currentCode + " to fly direct.";
  }

  return {
    distance_km: route.distance_km,
    fuel_required: route.fuel_required,
    direct_range_km: fullRange,
    flyable,
    note,
    via: !flyable && tooFar ? viaRoute(origin, destination, fullRange) : null
  };
}

function selectedRoute() {
  return destinations.find(route => route.destination_ident === byId("destination").value);
}

function routeDuration(minutes) {
  const value = Math.max(0, Math.round(Number(minutes) || 0));
  if (value < 60) return value + " min";
  return Math.floor(value / 60) + " h " + (value % 60) + " min";
}

function clockText(minutes) {
  const total = Math.max(0, Math.floor(Number(minutes) || 0));
  return String(Math.floor((total % 1440) / 60)).padStart(2, "0") + ":" +
    String(total % 60).padStart(2, "0");
}

function timeLeftText(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  if (total <= 0) return "Arriving";
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return rest + "m left";
  return hours + "h" + (rest ? " " + rest + "m" : "") + " left";
}

function etaText(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const day = Math.floor(total / 1440) + 1;
  return day === 1
    ? "ETA " + clockText(total)
    : "ETA D" + day + " " + clockText(total);
}

function updateInflightCard(route, startGameTime, progress) {
  const value = Math.max(0, Math.min(1, Number(progress) || 0));
  const percent = value * 100;
  byId("inflight-fill").style.width = percent + "%";
  display("inflight-percent", Math.round(percent) + "% complete");
  display("inflight-remaining", format(route.distance_km * (1 - value)) + " km remaining");
  display("inflight-left", timeLeftText(route.flight_minutes * (1 - value)));
  display("inflight-eta", etaText(startGameTime + route.flight_minutes));
  display("game-time-display", formatGameTime(startGameTime + route.flight_minutes * value));
  display("game-speed-display", "×" + GAME_TIME_SCALE);
}

function startInflight(route, flight, originCode, destinationCode) {
  display("inflight-title", originCode + " → " + destinationCode);
  display("inflight-subtitle",
    (flight.aircraft?.name || "Starter aircraft") + " · " + format(flight.speed_kmh || 220) + " km/h");
  display("inflight-burn", formatDetailed(burnRate(flight) * 100) + " L / 100 km");
  byId("inflight-fill").style.width = "0%";
  byId("inflight").hidden = false;
  byId("game").classList.add("in-flight");
  updateInflightCard(route, Number(flight.game_time) || 0, 0);
}

function hideInflight() {
  byId("game").classList.remove("in-flight");
  byId("inflight").hidden = true;
  byId("inflight-fill").style.width = "0%";
  window.MapApp?.renderArcs();
  window.dispatchEvent(new Event("plane-flight-finished"));
}

function updateJobsStatus(flight) {
  const available = flight?.delivery_offer_count ?? 0;
  display("jobs-status-label", available
    ? available + " job" + (available === 1 ? "" : "s") + " available"
    : "No jobs available");
  byId("jobs-status-dot").classList.toggle("inactive", available === 0);
}

document.addEventListener("game-state", event => updateJobsStatus(event.detail));

function renderRouteDetails() {
  const route = selectedRoute();
  const flyButton = byId("fly");
  const details = byId("route-details");
  const restrictionsList = byId("restrictions");
  restrictionsList.replaceChildren();
  renderRouteDeliveries(route?.destination_ident);

  if (!route) {
    flyButton.disabled = true;
    details.textContent = destinations.length
      ? "Choose a destination to see the flight requirements."
      : "No destinations are available from this airport.";
    window.MapApp?.clearRoute();
    return;
  }

  const reasons = restrictions(route);
  for (const reason of reasons) {
    const row = document.createElement("li");
    row.textContent = reason;
    restrictionsList.append(row);
  }
  flyButton.disabled = reasons.length > 0;

  let text = formatDetailed(route.distance_km) + " km · " + formatDetailed(route.fuel_required) + " L fuel · " +
    routeDuration(route.flight_minutes) + " · After landing: " +
    formatDetailed(saved.flight.fuel - route.fuel_required) + " L";
  if (route.would_destroy || Number(route.condition_loss) >= Number(saved.flight.aircraft_condition)) {
    text += " · Warning: aircraft will be destroyed.";
  }
  details.textContent = text;

  if (byId("flight-dialog").open && !reasons.length) {
    window.MapApp?.previewRoute(route.destination_ident);
  } else {
    window.MapApp?.clearRoute();
  }
}

function renderRouteDeliveries(ident) {
  const list = byId("route-deliveries");
  const deliveries = flightDeliveries(saved?.flight).filter(delivery => delivery.destination === ident);
  list.replaceChildren(...deliveries.map(delivery => {
    const row = document.createElement("li");
    row.textContent = "Delivery #" + delivery.id + " · " + deliverySummary(delivery, saved.flight.game_time);
    return row;
  }));
  list.hidden = deliveries.length === 0;
}

function openFlightDialog(ident) {
  if (ident && ident === saved?.flight.location.ident) {
    const deliveries = flightDeliveries(saved.flight).filter(delivery => delivery.destination === ident);
    const details = deliveries.map(delivery => deliverySummary(delivery, saved.flight.game_time));
    showInfo("Flight plan · " + ident, ["You are already at this airport.", ...details].join("\n"));
    return;
  }
  if (!ident && !destinations.length) {
    showInfo("Flight plan · " + (saved?.flight.location.ident || ""), "No destinations are available from this airport.");
    return;
  }
  const select = byId("destination");
  requestedDestination = ident || null;
  if (!ident && !select.value) {
    const first = destinations.find(route => restrictions(route).length === 0);
    if (first) select.value = first.destination_ident;
  }
  byId("game").classList.add("planning");
  const dialog = byId("flight-dialog");
  if (!dialog.open) dialog.showModal();
  if (ident) loadRoutes();
  else renderRouteDetails();
}

async function loadRoutes() {
  if (!saved) return;
  const attempt = ++loadingRoutes;
  const flight = saved.flight;
  destinations = [];
  const select = byId("destination");
  select.replaceChildren(new Option("Select destination", ""));
  select.disabled = true;
  byId("fly").disabled = true;
  byId("refresh-routes").hidden = true;
  byId("restrictions").replaceChildren();
  renderRouteDeliveries(requestedDestination);
  display("route-details", "Loading destinations…");
  try {
    let routes;
    if (saved.source === "local") {
      routes = await localRoutes(flight);
      routeVersion = Number(flight.state_version) || 1;
    } else {
      const data = await apiRequest("/api/v1/games/" + encodeURIComponent(flight.id) + "/routes");
      if (attempt !== loadingRoutes) return;
      routes = data.routes;
      routeVersion = data.state_version;
    }
    if (attempt !== loadingRoutes) return;
    for (const route of routes) {
      const code = route.iata_code || route.destination_ident;
      const title = route.name ? route.name + " (" + code + ")" : code;
      const option = new Option(title, route.destination_ident);
      option.disabled = restrictions(route).length > 0;
      select.add(option);
    }
    destinations = routes;
    select.disabled = !routes.some(route => restrictions(route).length === 0);
    if (requestedDestination && byId("flight-dialog").open) {
      select.value = requestedDestination;
      if (!select.value) {
        display("route-details", "No route is available to " + requestedDestination + " from this airport.");
        window.MapApp?.clearRoute();
        return;
      }
    }
    renderRouteDetails();
  } catch (error) {
    if (attempt !== loadingRoutes) return;
    display("route-details", error.message);
    byId("refresh-routes").hidden = false;
  }
}

async function depart(route) {
  if (departing || !route) return false;
  if (restrictions(route).length) return false;
  if ((route.would_destroy || Number(route.condition_loss) >= Number(saved.flight.aircraft_condition)) &&
      !window.confirm("This flight will destroy the aircraft. Depart anyway?")) return false;
  departing = true;
  const flight = saved.flight;
  const originIdent = flight.location.ident;
  const destinationIdent = route.destination_ident;
  const map = window.MapApp;
  const originCode = map?.airportCode(originIdent) || originIdent;
  const destinationCode = map?.airportCode(destinationIdent) || destinationIdent;
  byId("fly").disabled = true;
  byId("destination").disabled = true;
  byId("pause").disabled = true;
  let inflightVisible = false;
  try {
    let next;
    let deliveryEvents;
    if (saved.source === "local") {
      const condition = Math.max(0, Math.round((Number(flight.aircraft_condition) - route.condition_loss) * 100) / 100);
      next = {
        ...flight,
        location: { ident: destinationIdent, name: route.name },
        fuel: Math.max(0, Math.round((Number(flight.fuel) - route.fuel_required) * 100) / 100),
        aircraft_condition: condition,
        status: condition === 0 ? "lost" : flight.status,
        game_time: Number(flight.game_time || 0) + Number(route.flight_minutes || 0)
      };
    } else {
      if (!pendingFlyCommand || pendingFlyCommand.gameId !== flight.id ||
          pendingFlyCommand.destinationIdent !== destinationIdent ||
          pendingFlyCommand.expectedVersion !== routeVersion) {
        pendingFlyCommand = {
          gameId: flight.id,
          destinationIdent,
          expectedVersion: routeVersion,
          commandId: newId()
        };
      }
      const { saved: nextSaved, result } = await sendCommand(flight, "fly", {
        destination_ident: destinationIdent
      }, pendingFlyCommand.expectedVersion, pendingFlyCommand.commandId);
      pendingFlyCommand = null;
      next = nextSaved.flight;
      deliveryEvents = result?.delivery_events;
      next.location = { ident: destinationIdent, name: route.name };
    }

    const flightMinutes = Math.max(0,
      Number(next.game_time || 0) - Number(flight.game_time || 0)) || Number(route.flight_minutes || 0);
    const animatedRoute = { ...route, flight_minutes: flightMinutes };
    const dialog = byId("flight-dialog");
    if (dialog.open) dialog.close();
    map?.closePopup();
    addEvent("Departed " + shortAirportName(map?.airportName(originIdent) || originIdent), clockText(flight.game_time));
    startInflight(animatedRoute, flight, originCode, destinationCode);
    inflightVisible = true;

    await map?.animateFlight?.(originIdent, destinationIdent, flightMinutes * GAME_MS_PER_MINUTE,
      progress => updateInflightCard(animatedRoute, Number(flight.game_time) || 0, progress));

    saved = saveFlight(saved.source, next);
    map?.setFlight(next);
    updatePanel(next);
    hideInflight();
    inflightVisible = false;
    addEvent(next.status === "lost" ? "Aircraft destroyed" : "Arrived at " + destinationCode,
      "−" + format(route.fuel_required) + " L");
    showDeliveryEvents(deliveryEvents);
    await loadRoutes();
    return true;
  } catch (error) {
    if (error.code === "STALE_STATE") {
      pendingFlyCommand = null;
      requestedDestination = null;
      saved = await resumeFlight();
      map?.setFlight(saved.flight);
      updatePanel(saved.flight);
      await loadRoutes();
      display("event", "Game updated. Choose a destination again.");
      return false;
    }
    if (byId("flight-dialog").open) display("route-details", error.message);
    else showInfo("Flight plan · " + originCode, error.message);
    byId("fly").disabled = false;
    byId("destination").disabled = false;
    return false;
  } finally {
    if (inflightVisible) hideInflight();
    departing = false;
    byId("pause").disabled = false;
  }
}

async function fly() {
  const route = selectedRoute();
  if (!route) return;
  await depart(route);
}

async function flyToAirport(ident) {
  if (!saved || departing) return;
  const map = window.MapApp;
  const origin = map?.getAirport(saved.flight.location.ident);
  const destination = map?.getAirport(ident);
  if (!origin || !destination) return;
  const info = airportFlightInfo(ident);
  if (!info?.flyable) {
    if (info?.note) showInfo("Flight plan · " + (map?.airportCode(ident) || ident), info.note);
    return;
  }
  const quoted = destinations.find(route => route.destination_ident === ident);
  if (saved.source === "server" && !quoted) {
    openFlightDialog(ident);
    return;
  }
  await depart(quoted || buildRoute(origin, destination, saved.flight));
}

window.getAirportFlightInfo = airportFlightInfo;
window.flyToAirport = flyToAirport;

byId("destination").onchange = renderRouteDetails;
byId("fly").onclick = fly;
byId("refresh-routes").onclick = loadRoutes;
byId("open-flights").onclick = () => {
  byId("menu").close();
  openFlightDialog();
};
byId("flight-dialog").addEventListener("close", () => {
  requestedDestination = null;
  byId("game").classList.remove("planning");
  window.MapApp?.clearRoute();
  if (!departing) window.MapApp?.resetView();
});
