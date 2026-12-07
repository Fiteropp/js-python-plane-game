"use strict";

let destinations = [];
let routeVersion;
let loadingRoutes = 0;
let commandId;
let departing = false;

async function localRoutes(flight) {
  const response = await fetch("/api/airports");
  if (!response.ok) throw new Error("Airport database is unavailable. Please retry.");
  const data = await response.json();
  const airports = data.airports.map(a => [a.ident, a.name, Number(a.latitude_deg), Number(a.longitude_deg), a.is_active]);
  const origin = airports.find(a => a[0] === flight.location.ident);
  if (!origin) throw new Error("Current airport is missing from the airport database.");
  const rad = Math.PI / 180;
  return airports.filter(a => a !== origin).map(([id, name, lat, lon, active]) => {
    const h = Math.sin((lat - origin[2]) * rad / 2) ** 2 +
      Math.cos(lat * rad) * Math.cos(origin[2] * rad) * Math.sin((lon - origin[3]) * rad / 2) ** 2;
    const km = Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 100) / 100;
    const burn = flight.aircraft_condition < 50 ? 0.125 : 0.1;
    const blocked = [];
    if (km < 50) blocked.push("OUT_OF_RANGE");
    if (!active) blocked.push("AIRPORT_UNAVAILABLE");
    return { destination_ident: id, name, distance_km: km, fuel_required: Math.ceil((5 + km * burn) * 100) / 100,
      condition_loss: Math.ceil((1 + km / 200) * 100 - 1e-10) / 100,
      flight_minutes: Math.ceil(30 + km / (flight.aircraft_condition < 50 ? 240 : 300) * 60), blocked_by: blocked };
  }).filter(route => route.distance_km <= 800);
}

function restrictions(route) {
  const reasons = [];
  if (saved.flight.status !== "active") reasons.push("Game has ended");
  if (Number(saved.flight.aircraft_condition) <= 0) reasons.push("Aircraft destroyed");
  if (route.blocked_by.includes("OUT_OF_RANGE")) reasons.push("Outside the 50–800 km range");
  if (route.blocked_by.includes("AIRPORT_LOCKED")) {
    let reason = route.lock_reason || "Airport restricted";
    if (route.locked_until_game_time != null) reason += " until game minute " + route.locked_until_game_time;
    reasons.push(reason);
  }
  if (route.blocked_by.includes("AIRPORT_UNAVAILABLE")) reasons.push("Airport is closed to flights");
  if (route.blocked_by.includes("GAME_FINISHED")) reasons.push("Game has ended");
  if (route.blocked_by.includes("AIRCRAFT_DESTROYED")) reasons.push("Aircraft destroyed");
  if (route.blocked_by.includes("INSUFFICIENT_FUEL") || Number(route.fuel_required) > Number(saved.flight.fuel)) {
    reasons.push("Needs " + format(route.fuel_required) + " L; only " + format(saved.flight.fuel) + " L available");
  }
  for (const code of route.blocked_by) {
    if (!["OUT_OF_RANGE", "AIRPORT_LOCKED", "INSUFFICIENT_FUEL", "AIRPORT_UNAVAILABLE", "GAME_FINISHED", "AIRCRAFT_DESTROYED"].includes(code)) reasons.push("Unavailable: " + code);
  }
  return reasons;
}

function selectedRoute() {
  return destinations.find(route => route.destination_ident === byId("destination").value);
}

function previewRoute() {
  commandId = null;
  const route = selectedRoute();
  byId("fly").disabled = !route || restrictions(route).length > 0;
  let details = "Choose a destination to see the flight requirements.";
  if (route) {
    details = format(route.distance_km) + " km · Estimated fuel: " + format(route.fuel_required) + " L · After landing: " +
      format(saved.flight.fuel - route.fuel_required) + " L";
    if (route.would_destroy || Number(route.condition_loss) >= Number(saved.flight.aircraft_condition)) details += " · Warning: aircraft will be destroyed.";
  }
  display("route-details", details);
}

async function loadRoutes() {
  const attempt = ++loadingRoutes;
  const flight = saved.flight;
  destinations = [];
  const select = byId("destination");
  select.replaceChildren(new Option("Select destination", ""));
  select.disabled = true;
  byId("fly").disabled = true;
  byId("refresh-routes").hidden = true;
  byId("restrictions").replaceChildren();
  display("route-details", "Loading destinations…");
  try {
    let routes;
    if (saved.source === "local") {
      routes = await localRoutes(flight);
    } else {
      const response = await fetch("/api/v1/games/" + encodeURIComponent(flight.id) + "/routes");
      if (!response.ok) throw new Error("Routes unavailable (HTTP " + response.status + ").");
      const data = await response.json();
      if (attempt !== loadingRoutes) return;
      routes = data.routes;
      routeVersion = data.state_version;
    }
    if (attempt !== loadingRoutes) return;
    for (const route of routes) {
      const title = route.name ? route.name + " (" + route.destination_ident + ")" : route.destination_ident;
      const reasons = restrictions(route);
      const option = new Option(title, route.destination_ident);
      option.disabled = reasons.length > 0;
      select.add(option);
      if (reasons.length) {
        const row = document.createElement("li");
        row.textContent = title + " — " + reasons.join(". ");
        byId("restrictions").append(row);
      }
    }
    destinations = routes;
    select.disabled = !routes.some(route => !restrictions(route).length);
    previewRoute();
    if (select.disabled) display("route-details", "No destinations available from this airport.");
  } catch (error) {
    if (attempt !== loadingRoutes) return;
    display("route-details", error.message);
    byId("refresh-routes").hidden = false;
  }
}

async function fly() {
  const route = selectedRoute();
  if (departing || !route || restrictions(route).length) return;
  if ((route.would_destroy || Number(route.condition_loss) >= Number(saved.flight.aircraft_condition)) &&
      !window.confirm("This flight will destroy the aircraft. Depart anyway?")) return;
  departing = true;
  const flight = saved.flight;
  byId("fly").disabled = true;
  byId("destination").disabled = true;
  byId("pause").disabled = true;
  try {
    let next;
    if (saved.source === "local") {
      const condition = Math.max(0, Math.round((flight.aircraft_condition - route.condition_loss) * 100) / 100);
      next = { ...flight, location: { ident: route.destination_ident, name: route.name },
        fuel: Math.round((flight.fuel - route.fuel_required) * 100) / 100, aircraft_condition: condition,
        game_time: (flight.game_time || 0) + route.flight_minutes,
        status: condition === 0 ? "lost" : flight.status };
    } else {
      commandId ||= crypto.randomUUID();
      const response = await fetch("/api/v1/games/" + encodeURIComponent(flight.id) + "/commands", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command_id: commandId, expected_version: routeVersion, type: "fly", params: { destination_ident: route.destination_ident } })
      });
      const data = await response.json();
      if (data.code === "STALE_STATE") {
        saved = await resumeFlight();
        updatePanel(saved.flight);
        await loadRoutes();
        display("event", "Game updated. Choose a destination again.");
        return;
      }
      if (!response.ok) throw new Error(data.error || "Departure could not be confirmed (HTTP " + response.status + ").");
      next = data.state;
    }
    saved = saveFlight(saved.source, next);
    updatePanel(next);
    display("event", "Arrived at " + next.location.ident);
    await loadRoutes();
  } catch (error) {
    display("route-details", error.message);
    byId("fly").disabled = false;
    byId("destination").disabled = false;
  } finally {
    departing = false;
    byId("pause").disabled = false;
  }
}

async function openService(kind) {
  const dialog = byId("airport-service");
  const flight = saved.flight;
  display("service-title", kind + " · " + flight.location.ident);
  dialog.showModal();
  if (kind === "Fuel trading") {
    const market = flight.market;
    display("service-info", "Tank: " + format(flight.fuel) + " / " + format(flight.fuel_capacity) + " L. " +
      (market ? "Buy " + market.buy_price + " / sell " + market.sell_price + " credits per litre." : "No trading prices available."));
    return;
  }
  if (saved.source === "local") {
    display("service-info", "No delivery offers at this airport in local play.");
    return;
  }
  display("service-info", "Loading offers…");
  try {
    const response = await fetch("/api/v1/games/" + encodeURIComponent(flight.id) + "/offers");
    if (!response.ok) throw new Error("Delivery offers unavailable.");
    const data = await response.json();
    if (dialog.open && byId("service-title").textContent === kind + " · " + flight.location.ident)
      display("service-info", data.offers.map(o => o.destination_ident + " · " + o.reward_money + " credits").join(" / ") || "No delivery offers.");
  } catch {
    if (dialog.open && byId("service-title").textContent.startsWith("Deliveries")) display("service-info", "Delivery offers unavailable.");
  }
}

byId("destination").onchange = previewRoute;
byId("fly").onclick = fly;
byId("refresh-routes").onclick = loadRoutes;
byId("jobs").onclick = () => openService("Deliveries");
byId("market").onclick = () => openService("Fuel trading");
