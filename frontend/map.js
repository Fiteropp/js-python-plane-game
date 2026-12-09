const MapApp = (function() {
  let map = null;
  let tileLayer = null;
  let markersCluster = null;
  let planeMarker = null;
  const deliveryObjectives = new Map();
  let routeLayer = null;
  let flightLayer = null;
  let arcsLayer = null;
  let allAirports = [];
  let airportIndex = {};
  let currentAirportIdent = null;
  let airportAccess = {};
  let currentFlight = null;
  let initialized = false;
  let loadingAirports = null;
  let planePosition = null;
  let nearbyOnly = true;
  let airportIconCache = null;
  let controlsBound = false;
  let viewportFiltered = false;
  let markerRefreshTimer = null;

  const ACCENT_BLUE = "#3688eb";
  const MARKER_STROKE = "#deddda";
  const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  const ARC_MIN_ZOOM = 6;
  const ARC_COUNT = 8;
  const NEARBY_RADIUS_KM = 2000;
  const NEARBY_STORAGE_KEY = "plane-survival.nearby-airports";
  const RECENTER_ZOOM = 6;
  const PLANE_PATH = "M276.3500061035156,293.3999938964844L275,287.25L277.625,284.625C278.75,283.5,279.125,282,278.75,281.25C278,280.875,276.5,281.25,275.375,282.375L272.75,285L266.6000061035156,283.6499938964844C266.2250061035156,283.57501220703125,265.92498779296875,283.7250061035156,265.7749938964844,284.0249938964844L265.54998779296875,284.3999938964844C265.3999938964844,284.7749938964844,265.4750061035156,285.1499938964844,265.7749938964844,285.375L269.75,288L268.25,290.25L266,290.25L265.25,291L267.5,292.5L269,294.75L269.75,294L269.75,291.75L272,290.25L274.625,294.2250061035156C274.8500061035156,294.5249938964844,275.2250061035156,294.6000061035156,275.6000061035156,294.45001220703125L275.9750061035156,294.29998779296875C276.2749938964844,294.07501220703125,276.42498779296875,293.7749938964844,276.3500061035156,293.3999938964844Z";

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function formatNumber(value) {
    return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
  }

  function readNearbyPreference() {
    try {
      return localStorage.getItem(NEARBY_STORAGE_KEY) !== "false";
    } catch {
      return true;
    }
  }

  function saveNearbyPreference(value) {
    try {
      localStorage.setItem(NEARBY_STORAGE_KEY, value ? "true" : "false");
    } catch {
      // Storage can be unavailable (private mode, embedded views); keep the in-memory setting.
    }
  }

  function currentIdent(flight) {
    return flight?.location_ident || flight?.location?.ident || null;
  }

  function currentGameTime() {
    return Number(currentFlight?.game_time || 0);
  }

  function isAirportLocked(ident) {
    const access = airportAccess[ident];
    if (!access || !access.is_locked) return false;
    const until = access.locked_until_game_time;
    const visit = access.unlock_at_visit_seq;
    if (until == null && visit == null) return true;
    if (until != null && currentGameTime() < Number(until)) return true;
    return false;
  }

  function createPlaneIcon() {
    const svg = `
      <svg class="plane-svg" xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
        <circle cx="18" cy="18" r="17.25" fill="#ffffff" stroke="${MARKER_STROKE}" stroke-width="1.5"/>
        <svg x="9" y="9" width="18" height="18" viewBox="263 279 18 18">
          <path d="${PLANE_PATH}" fill="${ACCENT_BLUE}"/>
        </svg>
      </svg>
    `.trim();

    return L.divIcon({
      className: "plane-marker-icon",
      html: svg,
      iconSize: [36, 36],
      iconAnchor: [18, 18],
      popupAnchor: [0, -18]
    });
  }

  function createAirportIcon(unavailable = false) {
    const stroke = unavailable ? "#7d7a75" : ACCENT_BLUE;
    const fill = unavailable ? "#f6f5f4" : "#ffffff";
    const opacity = unavailable ? 0.8 : 1;
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18" style="opacity:${opacity}">
        <circle cx="9" cy="9" r="4.25" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>
      </svg>
    `.trim();

    return L.divIcon({
      className: "airport-marker-icon",
      html: svg,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
      popupAnchor: [0, -9]
    });
  }

  function airportIcon(unavailable = false) {
    if (!airportIconCache) {
      airportIconCache = {
        available: createAirportIcon(false),
        unavailable: createAirportIcon(true)
      };
    }
    return unavailable ? airportIconCache.unavailable : airportIconCache.available;
  }

  function createClusterIcon(count) {
    const zoom = map ? map.getZoom() : 2;
    if (zoom < 2.2) {
      return L.divIcon({
        className: "airport-cluster-icon",
        html: `<div style="width:10px;height:10px;border-radius:50%;background:#fff;border:1.5px solid ${ACCENT_BLUE};"></div>`,
        iconSize: [10, 10],
        iconAnchor: [5, 5]
      });
    }

    let size = 32;
    if (count >= 100) size = 44;
    else if (count >= 10) size = 38;
    const fontSize = count >= 1000 ? 10 : count >= 100 ? 11 : 12;

    return L.divIcon({
      className: "airport-cluster-icon",
      html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:#fff;border:1.5px solid ${MARKER_STROKE};box-shadow:0 2px 8px rgba(0,0,0,.18);display:flex;align-items:center;justify-content:center;color:${ACCENT_BLUE};font-size:${fontSize}px;font-weight:600;">${count}</div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2]
    });
  }

  function setMapStatus(text) {
    const status = document.getElementById("map-status");
    if (!status) return;
    status.textContent = text || "";
    status.hidden = !text;
  }

  function showMapFallback(message) {
    const fallback = document.getElementById("map-fallback");
    if (!fallback) return;
    const paragraph = fallback.querySelector("p");
    if (paragraph && message) paragraph.textContent = message;
    fallback.hidden = false;
  }

  function hideMapFallback() {
    const fallback = document.getElementById("map-fallback");
    if (fallback) fallback.hidden = true;
  }

  function initMap() {
    if (initialized) {
      map.invalidateSize();
      return;
    }
    if (typeof L === "undefined") throw new Error("Leaflet failed to load.");

    const worldBounds = L.latLngBounds([[-85.0511, -180], [85.0511, 180]]);
    map = L.map("map", {
      center: [20, 20],
      zoom: 3,
      minZoom: 3,
      maxZoom: 11,
      zoomSnap: 0.5,
      zoomDelta: 0.5,
      zoomControl: false,
      attributionControl: true,
      maxBounds: worldBounds,
      maxBoundsViscosity: 0.8,
      scrollWheelZoom: true,
      worldCopyJump: false,
      preferCanvas: true,
      // Leaflet scales tiles and markers with GPU transforms during zoom.
      // Keeping these animations enabled makes zooming feel smooth; the
      // expensive parts (retina tiles, marker shadows) are reduced below.
      fadeAnimation: true,
      zoomAnimation: true,
      markerZoomAnimation: true,
      zoomAnimationThreshold: 4
    });
    map.attributionControl.setPrefix(false);

    tileLayer = L.tileLayer(TILE_URL, {
      minZoom: 2,
      maxZoom: 19,
      maxNativeZoom: 19,
      crossOrigin: true,
      // Retina tiles need four times as many requests. Standard tiles are
      // slightly softer on high-DPI screens but zoom and pan much faster.
      detectRetina: false,
      // Let Leaflet keep loading tiles during the zoom animation, and keep a
      // larger buffer so short pans reuse tiles that are already loaded.
      updateWhenZooming: true,
      keepBuffer: 3,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
    }).addTo(map);

    map.createPane("routeArcs");
    map.getPane("routeArcs").style.zIndex = 450;

    arcsLayer = L.layerGroup().addTo(map);

    markersCluster = L.markerClusterGroup({
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      zoomToBoundsOnClick: true,
      maxClusterRadius: 55,
      disableClusteringAtZoom: 6,
      chunkedLoading: true,
      removeOutsideVisibleBounds: true,
      animate: true,
      animateAddingMarkers: false,
      iconCreateFunction: cluster => createClusterIcon(cluster.getChildCount())
    });
    map.addLayer(markersCluster);

    planeMarker = L.marker([0, 0], {
      icon: createPlaneIcon(),
      zIndexOffset: 1000,
      keyboard: false,
      opacity: 0
    }).addTo(map);

    map.on("moveend", () => {
      if (!initialized) return;
      renderArcs();
      refreshMarkersForViewport();
    });
    window.addEventListener("resize", () => {
      if (map) map.invalidateSize();
    });

    bindMapControls();
    initialized = true;
  }

  function normalizeAirports(rows) {
    return (rows || [])
      .map(row => ({
        ...row,
        latitude_deg: Number(row.latitude_deg),
        longitude_deg: Number(row.longitude_deg),
        active: row.is_active == null ? true : Boolean(Number(row.is_active))
      }))
      .filter(row => Number.isFinite(row.latitude_deg) && Number.isFinite(row.longitude_deg));
  }

  async function loadAirports() {
    if (allAirports.length) return allAirports;
    if (loadingAirports) return loadingAirports;

    loadingAirports = (async () => {
      setMapStatus("Loading airports…");
      let rows = null;
      for (const url of ["/api/v1/airports", "/api/airports"]) {
        try {
          const response = await fetch(url, { headers: { Accept: "application/json" } });
          if (!response.ok) continue;
          const data = await response.json();
          rows = data.airports || data;
          break;
        } catch (error) {
          console.warn("Airport request failed:", url, error);
        }
      }
      if (!rows) throw new Error("Airport data is unavailable.");

      allAirports = normalizeAirports(rows);
      airportIndex = {};
      for (const airport of allAirports) airportIndex[airport.ident] = airport;
      setMapStatus("");
      return allAirports;
    })();

    try {
      return await loadingAirports;
    } finally {
      loadingAirports = null;
    }
  }

  function updatePlaneMarker() {
    const airport = airportIndex[currentAirportIdent];
    if (!airport) {
      planePosition = null;
      if (planeMarker) planeMarker.setOpacity(0);
      return;
    }
    planePosition = [airport.latitude_deg, airport.longitude_deg];
    if (!planeMarker) return;
    planeMarker.setLatLng(planePosition);
    planeMarker.setOpacity(1);
  }

  function getPlanePosition() {
    if (planePosition) return { lat: planePosition[0], lng: planePosition[1] };
    const airport = airportIndex[currentAirportIdent];
    return airport ? { lat: airport.latitude_deg, lng: airport.longitude_deg } : null;
  }

  function setPlaneRotation(degrees) {
    const glyph = planeMarker?.getElement()?.querySelector(".plane-svg");
    if (glyph) glyph.style.transform = "rotate(" + degrees.toFixed(1) + "deg)";
  }

  function pathPoint(projected, progress) {
    const scaled = Math.max(0, Math.min(1, progress)) * (projected.length - 1);
    const index = Math.min(projected.length - 2, Math.floor(scaled));
    const local = scaled - index;
    const start = projected[index];
    const end = projected[index + 1] || start;
    return L.point(start.x + (end.x - start.x) * local, start.y + (end.y - start.y) * local);
  }

  function pathHeading(projected, progress) {
    const back = pathPoint(projected, Math.max(0, progress - 0.004));
    const ahead = pathPoint(projected, Math.min(1, progress + 0.004));
    const dx = ahead.x - back.x;
    const dy = ahead.y - back.y;
    if (!dx && !dy) return 0;
    // The plane glyph points north-east at rest, so remove its 45° offset.
    return Math.atan2(dx, -dy) * 180 / Math.PI - 45;
  }

  function arcPoints(from, to) {
    const p0 = map.project([from.latitude_deg, from.longitude_deg], 0);
    const p1 = map.project([to.latitude_deg, to.longitude_deg], 0);
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const length = Math.hypot(dx, dy) || 1;
    const bend = length * 0.09;
    const control = L.point(
      (p0.x + p1.x) / 2 - (dy / length) * bend,
      (p0.y + p1.y) / 2 + (dx / length) * bend
    );
    const points = [];
    for (let step = 0; step <= 32; step += 1) {
      const t = step / 32;
      const inverse = 1 - t;
      points.push(map.unproject([
        inverse * inverse * p0.x + 2 * inverse * t * control.x + t * t * p1.x,
        inverse * inverse * p0.y + 2 * inverse * t * control.y + t * t * p1.y
      ], 0));
    }
    return points;
  }

  function closestAirports(origin, count) {
    return allAirports
      .filter(airport => airport.ident !== origin.ident && airport.active)
      .filter(airport => !nearbyOnly || isWithinRadius(
        origin.latitude_deg, origin.longitude_deg,
        airport.latitude_deg, airport.longitude_deg, NEARBY_RADIUS_KM))
      .map(airport => ({
        airport,
        km: cachedDistance(origin.latitude_deg, origin.longitude_deg, airport.latitude_deg, airport.longitude_deg)
      }))
      .sort((a, b) => a.km - b.km)
      .slice(0, count);
  }

  function renderArcs() {
    if (!map || !arcsLayer) return;
    arcsLayer.clearLayers();
    if (map.getZoom() < ARC_MIN_ZOOM) return;
    const game = document.getElementById("game");
    if (game?.classList.contains("planning") || game?.classList.contains("in-flight")) return;
    const origin = airportIndex[currentAirportIdent];
    if (!origin) return;

    for (const { airport } of closestAirports(origin, ARC_COUNT)) {
      const points = arcPoints(origin, airport);
      arcsLayer.addLayer(L.polyline(points, {
        pane: "routeArcs",
        className: "route-arc-casing",
        color: "#ffffff",
        weight: 4,
        opacity: 0.65,
        lineCap: "round",
        interactive: false
      }));
      arcsLayer.addLayer(L.polyline(points, {
        pane: "routeArcs",
        className: "route-arc",
        color: ACCENT_BLUE,
        weight: 1.8,
        opacity: 0.6,
        dashArray: "3 7",
        lineCap: "round",
        interactive: false
      }));
    }
  }

  function hideArcs() {
    if (arcsLayer) arcsLayer.clearLayers();
  }

  function airportPopupHtml(airport) {
    const info = typeof window.getAirportFlightInfo === "function"
      ? window.getAirportFlightInfo(airport.ident)
      : null;
    const distance = info?.distance_km ?? haversineDistance(
      airportIndex[currentAirportIdent]?.latitude_deg,
      airportIndex[currentAirportIdent]?.longitude_deg,
      airport.latitude_deg,
      airport.longitude_deg
    );
    const originCode = airportCode(currentAirportIdent);
    const region = airportMeta(airport.ident);
    const code = airportCode(airport.ident);

    let html =
      `<div class="airport-popup">` +
        `<div class="popup-heading"><span class="popup-code">${escapeHtml(code)}</span>` +
        `<strong class="popup-name">${escapeHtml(airport.name || code)}</strong></div>` +
        `<div class="popup-meta">${escapeHtml(region)}</div>` +
        `<div class="popup-distance">${formatNumber(distance)} km from ${escapeHtml(originCode)}` +
        (info?.flyable ? ` · ${Number(info.fuel_required).toLocaleString("en-US", { maximumFractionDigits: 2 })} L` : "") +
        `</div>`;

    if (info?.note) html += `<div class="popup-note">${escapeHtml(info.note)}</div>`;

    if (info?.via) {
      const stops = info.via.stops.length;
      html += `<div class="popup-via">${formatNumber(info.via.distance_km)} km via ${stops} ` +
        `stop${stops === 1 ? "" : "s"}</div>` +
        `<div class="popup-path">${escapeHtml(info.via.codes.join(" → "))}</div>`;
    } else if (info && !info.flyable && !info.note && airport.active) {
      html += `<div class="popup-note">No multi-leg route is available for this aircraft.</div>`;
    }

    if (info?.flyable) {
      html += `<button type="button" class="btn btn-primary btn-sm popup-fly" data-fly-airport="${escapeHtml(airport.ident)}">Fly there</button>`;
    }

    html += `</div>`;
    return html;
  }

  function showAirportPopup(airport) {
    if (!map) return;
    const popup = L.popup({
      closeButton: true,
      autoPan: true,
      keepInView: true,
      maxWidth: 300,
      minWidth: 220,
      className: "airport-popup-wrap"
    })
      .setLatLng([airport.latitude_deg, airport.longitude_deg])
      .setContent(airportPopupHtml(airport))
      .openOn(map);

    const button = popup.getElement()?.querySelector(".popup-fly");
    if (button) {
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        popup.close();
        if (typeof window.flyToAirport === "function") window.flyToAirport(airport.ident);
      });
    }
  }

  function onAirportClick(airport) {
    if (!airport || airport.ident === currentAirportIdent) return;
    showAirportPopup(airport);
  }

  function renderAirportMarkers() {
    if (!markersCluster) return;

    updatePlaneMarker();
    markersCluster.clearLayers();

    const markers = [];
    const origin = planePosition;
    // At close zoom levels clustering is disabled, so trim the marker layer to
    // the visible viewport. Off-screen airports cannot be clicked anyway and
    // keeping hundreds of SVG markers in the DOM makes panning stutter.
    const viewport = map && map.getZoom() >= ARC_MIN_ZOOM
      ? map.getBounds().pad(0.15)
      : null;
    viewportFiltered = Boolean(viewport);

    for (const airport of allAirports) {
      if (airport.ident === currentAirportIdent) continue;
      if (nearbyOnly && origin &&
          !isWithinRadius(origin[0], origin[1], airport.latitude_deg, airport.longitude_deg, NEARBY_RADIUS_KM)) {
        continue;
      }
      if (viewport && !viewport.contains([airport.latitude_deg, airport.longitude_deg])) {
        continue;
      }

      const unavailable = !airport.active || isAirportLocked(airport.ident);
      const marker = L.marker([airport.latitude_deg, airport.longitude_deg], {
        icon: airportIcon(unavailable),
        title: `${airport.ident} — ${airport.name || ""}`,
        alt: `${airport.ident} ${airport.name || ""}`,
        keyboard: true,
        riseOnHover: true,
        riseOffset: 500
      });

      marker.bindTooltip(`${airportCode(airport.ident)} · ${airport.name || ""}`, {
        className: "airport-tooltip",
        direction: "top",
        offset: [0, -6],
        opacity: 1
      });
      marker.on("click", () => onAirportClick(airport));
      markers.push(marker);
    }

    markersCluster.addLayers(markers);
  }

  function refreshMarkersForViewport() {
    if (!initialized || !map) return;
    const shouldFilter = map.getZoom() >= ARC_MIN_ZOOM;
    if (!shouldFilter && !viewportFiltered) return;
    if (markerRefreshTimer !== null) clearTimeout(markerRefreshTimer);
    markerRefreshTimer = setTimeout(() => {
      markerRefreshTimer = null;
      renderAirportMarkers();
    }, 80);
  }

  function resetView() {
    if (!map) return;
    map.invalidateSize();
    const airport = airportIndex[currentAirportIdent];
    if (airport) {
      map.setView([airport.latitude_deg, airport.longitude_deg], 4, { animate: false });
    } else {
      map.setView([20, 20], 3, { animate: false });
    }
    renderArcs();
  }

  function recenter() {
    if (!map) return;
    const position = getPlanePosition();
    if (!position) {
      resetView();
      return;
    }
    map.closePopup();
    map.setView([position.lat, position.lng], Math.max(map.getZoom(), RECENTER_ZOOM), { animate: true });
    renderArcs();
  }

  function syncNearbyControl() {
    const button = document.getElementById("toggle-nearby");
    if (!button) return;
    button.setAttribute("aria-checked", nearbyOnly ? "true" : "false");
    button.title = nearbyOnly
      ? `Showing airports within ${formatNumber(NEARBY_RADIUS_KM)} km of the plane · click to show all`
      : "Showing all airports · click to hide airports far from the plane";
  }

  function setNearbyOnly(value) {
    nearbyOnly = Boolean(value);
    saveNearbyPreference(nearbyOnly);
    syncNearbyControl();
    if (markerRefreshTimer !== null) {
      clearTimeout(markerRefreshTimer);
      markerRefreshTimer = null;
    }
    if (initialized) {
      renderAirportMarkers();
      map?.closePopup();
    }
  }

  function bindMapControls() {
    if (controlsBound) return;
    controlsBound = true;
    nearbyOnly = readNearbyPreference();
    syncNearbyControl();
    document.getElementById("toggle-nearby")?.addEventListener("click", () => {
      setNearbyOnly(!nearbyOnly);
    });
    document.getElementById("recenter-map")?.addEventListener("click", recenter);
  }

  function setAirportMarkersVisible(visible) {
    if (!markersCluster || !map) return;
    if (visible && !map.hasLayer(markersCluster)) markersCluster.addTo(map);
    if (!visible && map.hasLayer(markersCluster)) map.removeLayer(markersCluster);
  }

  function clearRoute() {
    if (routeLayer) {
      routeLayer.remove();
      routeLayer = null;
    }
    setAirportMarkersVisible(true);
    renderArcs();
  }

  function previewRoute(ident) {
    if (!map) return;
    const from = airportIndex[currentAirportIdent];
    const to = airportIndex[ident];
    clearRoute();
    if (!from || !to) return;

    const origin = [from.latitude_deg, from.longitude_deg];
    const destination = [to.latitude_deg, to.longitude_deg];
    const points = arcPoints(from, to);
    const midpoint = points[Math.floor(points.length / 2)];
    const line = L.polyline(points, {
      color: ACCENT_BLUE,
      weight: 2,
      opacity: 0.9,
      dashArray: "7 7",
      lineCap: "round",
      lineJoin: "round"
    });

    hideArcs();
    setAirportMarkersVisible(false);
    map.fitBounds(L.latLngBounds([origin, destination]), {
      padding: [64, 64],
      maxZoom: 7,
      animate: false
    });
    routeLayer = L.layerGroup([
      line,
      L.circleMarker(origin, {
        radius: 5, color: ACCENT_BLUE, weight: 1.5, fillColor: ACCENT_BLUE, fillOpacity: 1
      }),
      L.circleMarker(destination, {
        radius: 5, color: ACCENT_BLUE, weight: 1.5, fillColor: "#ffffff", fillOpacity: 1
      }),
      L.tooltip({ permanent: true, direction: "bottom", className: "route-label", offset: [0, 7], opacity: 1 })
        .setLatLng(midpoint).setContent(airportCode(from.ident) + " → " + airportCode(to.ident))
    ]).addTo(map);
  }

  function buildFlightRoute(from, to, points) {
    const origin = [from.latitude_deg, from.longitude_deg];
    const destination = [to.latitude_deg, to.longitude_deg];
    return L.layerGroup([
      L.polyline(points, {
        pane: "routeArcs",
        color: "#ffffff",
        weight: 5,
        opacity: 0.7,
        lineCap: "round",
        interactive: false
      }),
      L.polyline(points, {
        pane: "routeArcs",
        color: ACCENT_BLUE,
        weight: 2,
        opacity: 0.95,
        dashArray: "5 7",
        lineCap: "round",
        lineJoin: "round",
        interactive: false
      }),
      L.circleMarker(origin, {
        radius: 4.5, color: ACCENT_BLUE, weight: 1.5, fillColor: ACCENT_BLUE, fillOpacity: 1, interactive: false
      }),
      L.circleMarker(destination, {
        radius: 5, color: ACCENT_BLUE, weight: 2, fillColor: "#ffffff", fillOpacity: 1, interactive: false
      }),
      L.tooltip({ permanent: true, direction: "bottom", className: "route-label", offset: [0, 7], opacity: 1 })
        .setLatLng(origin).setContent(airportCode(from.ident)),
      L.tooltip({ permanent: true, direction: "top", className: "route-label", offset: [0, -7], opacity: 1 })
        .setLatLng(destination).setContent(airportCode(to.ident))
    ]).addTo(map);
  }

  function animateFlight(originIdent, destinationIdent, durationMs, onProgress) {
    return new Promise(resolve => {
      // Respect the reduced-motion preference: jump straight to the arrival.
      if (document.documentElement.classList.contains("reduce-motion")) {
        durationMs = 0;
      }
      const from = airportIndex[originIdent] || airportIndex[currentAirportIdent];
      const to = airportIndex[destinationIdent];
      const draw = Boolean(map && planeMarker && from && to);
      let projected = null;

      if (draw) {
        map.closePopup();
        clearRoute();
        hideArcs();
        setAirportMarkersVisible(false);
        if (flightLayer) {
          flightLayer.remove();
          flightLayer = null;
        }
        const points = arcPoints(from, to);
        projected = points.map(point => map.project(point, 0));
        flightLayer = buildFlightRoute(from, to, points);
        planePosition = [from.latitude_deg, from.longitude_deg];
        planeMarker.setLatLng(planePosition);
        planeMarker.setOpacity(1);
        setPlaneRotation(pathHeading(projected, 0));
      }

      const duration = Math.max(0, Number(durationMs) || 0);
      const started = performance.now();

      function frame(now) {
        const progress = duration === 0 ? 1 : Math.min(1, (now - started) / duration);
        if (draw) {
          const point = map.unproject(pathPoint(projected, progress), 0);
          planePosition = [point.lat, point.lng];
          planeMarker.setLatLng(point);
          setPlaneRotation(pathHeading(projected, progress));
        }
        if (typeof onProgress === "function") onProgress(progress);
        if (progress < 1) {
          requestAnimationFrame(frame);
          return;
        }
        if (draw) {
          if (flightLayer) {
            flightLayer.remove();
            flightLayer = null;
          }
          setAirportMarkersVisible(true);
          renderArcs();
        }
        resolve();
      }

      requestAnimationFrame(frame);
    });
  }

  function setFlight(flight) {
    currentFlight = flight || null;
    const ident = currentIdent(flight);
    const changed = ident !== currentAirportIdent;
    currentAirportIdent = ident;
    airportAccess = {};
    for (const access of flight?.airport_access || []) {
      if (access?.airport_ident) airportAccess[access.airport_ident] = access;
    }

    if (initialized) {
      if (changed) {
        distanceCache.clear();
        renderAirportMarkers();
      } else updatePlaneMarker();
      renderArcs();
      renderDeliveryObjectives();
      if (changed) map?.closePopup();
    }
    if (typeof window.updatePanel === "function") window.updatePanel(flight);
  }

  async function show(flight) {
    setFlight(flight);
    try {
      initMap();
      hideMapFallback();
    } catch (error) {
      console.error("Failed to initialize the map:", error);
      showMapFallback(error.message || "Map unavailable");
      setMapStatus("");
      return;
    }
    try {
      await loadAirports();
      renderAirportMarkers();
    } catch (error) {
      console.warn("Failed to load airports:", error);
      setMapStatus("Airport data unavailable");
    }
    resetView();
    updatePlaneMarker();
    renderArcs();
    renderDeliveryObjectives();
    if (typeof window.updatePanel === "function") window.updatePanel(flight);
  }

  function renderDeliveryObjectives() {
    const groups = new Map();
    for (const delivery of flightDeliveries(currentFlight)) {
      if (!groups.has(delivery.destination)) groups.set(delivery.destination, []);
      groups.get(delivery.destination).push(delivery);
    }
    for (const [ident, layers] of deliveryObjectives) {
      if (groups.has(ident)) continue;
      layers.marker.remove();
      layers.line?.remove();
      deliveryObjectives.delete(ident);
    }

    const origin = getAirport(currentAirportIdent);
    for (const [ident, deliveries] of groups) {
      const airport = getAirport(ident);
      const delivery = deliveries[0];
      const lat = delivery.destination_latitude_deg ?? airport?.latitude_deg;
      const lng = delivery.destination_longitude_deg ?? airport?.longitude_deg;
      let layers = deliveryObjectives.get(ident);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        layers?.marker.remove();
        layers?.line?.remove();
        deliveryObjectives.delete(ident);
        continue;
      }

      if (!layers) {
        const marker = L.marker([lat, lng], { zIndexOffset: 1200 })
          .bindPopup("", { autoPan: false });
        marker.on("click", () => {
          marker.closePopup();
          openFlightDialog(ident);
        });
        marker.on("popupopen popupclose", event => {
          marker.getElement()?.classList.toggle("delivery-highlight", event.type === "popupopen");
        });
        layers = { marker, line: null, count: 0 };
        deliveryObjectives.set(ident, layers);
      }
      const { marker } = layers;
      if (layers.count !== deliveries.length) {
        layers.count = deliveries.length;
        const badge = layers.count > 1 ? '<span class="delivery-marker-count">' + layers.count + '</span>' : "";
        marker.setIcon(L.divIcon({
          className: "delivery-destination-marker",
          html: '<span class="delivery-package" aria-hidden="true"></span>' + badge,
          iconSize: [32, 32],
          iconAnchor: [16, 16],
          popupAnchor: [0, -16]
        }));
      }
      marker.setLatLng([lat, lng]);
      if (!map.hasLayer(marker)) marker.addTo(map);
      const label = deliveryAirportLabel(delivery.destination_name || airport?.name, ident);
      marker.getElement()?.setAttribute("aria-label", label + " · " + deliveries.length + " active deliveries");
      const popup = document.createElement("div");
      const heading = document.createElement("strong");
      heading.textContent = label;
      const summary = document.createElement("p");
      summary.textContent = deliveries.length === 1 ? "1 active delivery" : deliveries.length + " active deliveries";
      popup.append(heading, summary);
      marker.setPopupContent(popup);

      if (!origin || currentAirportIdent === ident) {
        layers.line?.remove();
        layers.line = null;
        continue;
      }
      const points = arcPoints(origin, { latitude_deg: lat, longitude_deg: lng });
      if (layers.line) {
        layers.line.setLatLngs(points);
      } else {
        layers.line = L.polyline(points, {
          pane: "routeArcs", className: "delivery-objective-line",
          color: "#c64600", weight: 3, opacity: 0.9, dashArray: "7 6", interactive: false
        }).addTo(map);
      }
    }
  }

  function resetFlight() {
    currentFlight = null;
    if (initialized) {
      for (const layers of deliveryObjectives.values()) {
        layers.marker.remove();
        layers.line?.remove();
      }
      deliveryObjectives.clear();
      renderAirportMarkers();
      renderArcs();
    }
  }

  function showDeliveryDestination(ident) {
    const marker = deliveryObjectives.get(ident)?.marker;
    if (!map || !marker) return;
    map.getContainer().scrollIntoView({ block: "nearest" });
    map.setView(marker.getLatLng(), Math.max(map.getZoom(), RECENTER_ZOOM), { animate: false });
    marker.openPopup();
  }

  function getAirport(ident) {
    return airportIndex[ident] || null;
  }

  function getAirports() {
    return allAirports;
  }

  function getView() {
    if (!map) return null;
    const center = map.getCenter();
    return { lat: center.lat, lng: center.lng, zoom: map.getZoom() };
  }

  function airportName(ident) {
    return airportIndex[ident]?.name || "";
  }

  function countryName(code) {
    if (!code) return "";
    try {
      return new Intl.DisplayNames(["en"], { type: "region" }).of(code) || code;
    } catch {
      return code;
    }
  }

  function airportCode(ident) {
    const airport = airportIndex[ident];
    return airport?.iata_code || ident || "";
  }

  function airportMeta(ident) {
    const airport = airportIndex[ident];
    if (!airport) return ident || "";
    const region = countryName(airport.iso_country) || airport.municipality || "";
    return [airportCode(ident), region].filter(Boolean).join(" · ");
  }

  function focusAirport(ident, zoom = 5) {
    const airport = airportIndex[ident];
    if (!map || !airport) return;
    map.setView([airport.latitude_deg, airport.longitude_deg], Math.max(map.getZoom(), zoom), { animate: true });
  }

  function closePopup() {
    if (map) map.closePopup();
  }

  const distanceCache = new Map();

  function haversineDistance(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const toRad = deg => deg * Math.PI / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
              Math.sin(dLon / 2) ** 2;
    const c = 2 * Math.asin(Math.min(1, Math.sqrt(a)));
    return Math.round(R * c * 100) / 100;
  }

  function cachedDistance(lat1, lon1, lat2, lon2) {
    const key = lat1.toFixed(4) + "," + lon1.toFixed(4) + "|" + lat2.toFixed(4) + "," + lon2.toFixed(4);
    let cached = distanceCache.get(key);
    if (cached === undefined) {
      cached = haversineDistance(lat1, lon1, lat2, lon2);
      distanceCache.set(key, cached);
    }
    return cached;
  }

  // Cheap bounding-box check before running the haversine formula for each
  // airport. Most airports are rejected with simple arithmetic.
  function isWithinRadius(originLat, originLon, lat, lon, radiusKm) {
    if (![originLat, originLon, lat, lon, radiusKm].every(Number.isFinite)) return false;
    if (Math.abs(lat - originLat) * 111.2 > radiusKm) return false;
    const lonDelta = Math.abs((((lon - originLon) % 360) + 540) % 360 - 180);
    const lonScale = Math.max(0.01, Math.cos(originLat * Math.PI / 180));
    if (lonDelta * 111.2 * lonScale > radiusKm) return false;
    return cachedDistance(originLat, originLon, lat, lon) <= radiusKm;
  }

  return {
    show,
    setFlight,
    resetFlight,
    previewRoute,
    clearRoute,
    resetView,
    recenter,
    fitWorld: resetView,
    focusAirport,
    showDeliveryDestination,
    closePopup,
    renderArcs,
    hideArcs,
    animateFlight,
    getAirport,
    getAirports,
    getPlanePosition,
    getView,
    airportName,
    airportCode,
    airportMeta,
    isAirportLocked,
    setNearbyOnly,
    isNearbyOnly: () => nearbyOnly,
    haversineDistance,
    clearDistanceCache: () => distanceCache.clear()
  };
})();

window.MapApp = MapApp;
