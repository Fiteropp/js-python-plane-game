const MapApp = (function() {
  let map = null;
  let markersCluster = null;
  let planeMarker = null;
  let routePolyline = null;
  let airportMarkers = {};
  let allAirports = [];
  let currentAirportIdent = null;
  let gameId = null;
  let playerKey = null;
  let gameState = null;
  let airportAccess = {};

  const PLANE_ICON = L.divIcon({
    className: 'plane-marker',
    html: '✈️',
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });

  const AIRPORT_ICON = L.divIcon({
    className: 'airport-marker',
    html: '',
    iconSize: [14, 14],
    iconAnchor: [7, 7]
  });

  const LOCKED_AIRPORT_ICON = L.divIcon({
    className: 'airport-marker locked',
    html: '',
    iconSize: [14, 14],
    iconAnchor: [7, 7]
  });

  const CURRENT_AIRPORT_ICON = L.divIcon({
    className: 'airport-marker current',
    html: '',
    iconSize: [18, 18],
    iconAnchor: [9, 9]
  });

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

  function formatDistance(km) {
    return `${km.toFixed(2)} km`;
  }

  function isAirportLocked(ident) {
    const access = airportAccess[ident];
    if (!access) return false;
    if (access.is_locked === 0 || access.is_locked === false) return false;
    if (access.locked_until_game_time === null || access.locked_until_game_time === undefined) return true;
    return gameState && gameState.game_time < access.locked_until_game_time;
  }

  function getLockRemainingMinutes(ident) {
    const access = airportAccess[ident];
    if (!access || access.locked_until_game_time === null) return null;
    if (!gameState) return null;
    const remaining = access.locked_until_game_time - gameState.game_time;
    return remaining > 0 ? remaining : 0;
  }

  function createAirportPopup(airport) {
    const locked = isAirportLocked(airport.ident);
    const remaining = getLockRemainingMinutes(airport.ident);
    let content = `
      <div class="airport-popup">
        <strong>${airport.ident}</strong> - ${airport.name}<br>
        <span class="airport-label">Fuel Buy:</span> <span class="airport-value">${airport.fuel_buy_price.toFixed(4)}</span> credits/L<br>
        <span class="airport-label">Fuel Sell:</span> <span class="airport-value">${airport.fuel_sell_price.toFixed(4)}</span> credits/L
    `;
    if (locked && remaining !== null) {
      content += `<br><span class="locked">🔒 Locked for ${remaining} more minutes</span>`;
    } else if (airport.ident === currentAirportIdent) {
      content += `<br><span class="airport-value">✈️ Current location</span>`;
    }
    content += '</div>';
    return content;
  }

  function updateAirportMarker(ident) {
    const marker = airportMarkers[ident];
    const airport = allAirports.find(a => a.ident === ident);
    if (!marker || !airport) return;

    const locked = isAirportLocked(ident);
    const isCurrent = ident === currentAirportIdent;

    if (isCurrent) {
      marker.setIcon(CURRENT_AIRPORT_ICON);
    } else if (locked) {
      marker.setIcon(LOCKED_AIRPORT_ICON);
    } else {
      marker.setIcon(AIRPORT_ICON);
    }

    marker.setPopupContent(createAirportPopup(airport));
  }

  function onAirportClick(airport) {
    if (airport.ident === currentAirportIdent) return;

    const locked = isAirportLocked(airport.ident);
    if (locked) {
      const remaining = getLockRemainingMinutes(airport.ident);
      alert(`Airport ${airport.ident} is locked for ${remaining} more minutes.`);
      return;
    }

    if (routePolyline) {
      map.removeLayer(routePolyline);
    }

    const current = allAirports.find(a => a.ident === currentAirportIdent);
    if (!current) return;

    const distance = haversineDistance(current.latitude_deg, current.longitude_deg, airport.latitude_deg, airport.longitude_deg);

    routePolyline = L.polyline([
      [current.latitude_deg, current.longitude_deg],
      [airport.latitude_deg, airport.longitude_deg]
    ], {
      color: '#3388ff',
      weight: 3,
      opacity: 0.8,
      dashArray: '10, 10'
    }).addTo(map);

    map.fitBounds(routePolyline.getBounds().pad(0.1), { maxZoom: 6 });

    showAirportInfo(airport, distance);
  }

  function showAirportInfo(airport, distance) {
    const locked = isAirportLocked(airport.ident);
    const remaining = getLockRemainingMinutes(airport.ident);
    const details = document.getElementById('airport-details');
    details.innerHTML = `
      <div class="airport-row"><span class="airport-label">ICAO:</span> <span class="airport-value">${airport.ident}</span></div>
      <div class="airport-row"><span class="airport-label">Name:</span> <span class="airport-value">${airport.name}</span></div>
      <div class="airport-row"><span class="airport-label">Coordinates:</span> <span class="airport-value">${airport.latitude_deg.toFixed(4)}, ${airport.longitude_deg.toFixed(4)}</span></div>
      <div class="airport-row"><span class="airport-label">Distance:</span> <span class="route-distance">${formatDistance(distance)}</span></div>
      <div class="airport-row"><span class="airport-label">Fuel Buy:</span> <span class="airport-value">${airport.fuel_buy_price.toFixed(4)}</span> credits/L</div>
      <div class="airport-row"><span class="airport-label">Fuel Sell:</span> <span class="airport-value">${airport.fuel_sell_price.toFixed(4)}</span> credits/L</div>
      ${locked ? `<div class="airport-row"><span class="locked">🔒 Locked for ${remaining} minutes</span></div>` : ''}
      ${airport.ident === currentAirportIdent ? '<div class="airport-row"><span class="airport-value">✈️ Current location</span></div>' : ''}
    `;
  }

  function updatePlaneInfo() {
    if (!gameState) return;
    const details = document.getElementById('plane-details');
    details.innerHTML = `
      <div class="airport-row"><span class="airport-label">Fuel:</span> <span class="airport-value">${parseFloat(gameState.plane.fuel).toFixed(2)} / ${parseFloat(gameState.plane.fuel_capacity).toFixed(2)} L</span></div>
      <div class="airport-row"><span class="airport-label">Condition:</span> <span class="airport-value">${parseFloat(gameState.plane.condition_pct).toFixed(2)}%</span></div>
      <div class="airport-row"><span class="airport-label">Money:</span> <span class="airport-value">${parseFloat(gameState.money).toFixed(2)} credits</span></div>
      <div class="airport-row"><span class="airport-label">Reputation:</span> <span class="airport-value">${gameState.reputation}</span></div>
      <div class="airport-row"><span class="airport-label">Game Time:</span> <span class="airport-value">${gameState.game_time} min</span></div>
      <div class="airport-row"><span class="airport-label">Location:</span> <span class="airport-value">${gameState.location_ident}</span></div>
    `;
  }

  function renderAirportMarkers() {
    if (!markersCluster) return;

    markersCluster.clearLayers();
    airportMarkers = {};

    allAirports.forEach(airport => {
      if (airport.ident === currentAirportIdent) return;

      const locked = isAirportLocked(airport.ident);
      const icon = locked ? LOCKED_AIRPORT_ICON : AIRPORT_ICON;

      const marker = L.marker([airport.latitude_deg, airport.longitude_deg], {
        icon: icon,
        title: `${airport.ident} - ${airport.name}`
      });

      marker.bindPopup(createAirportPopup(airport));

      marker.on('click', () => onAirportClick(airport));

      airportMarkers[airport.ident] = marker;
      markersCluster.addLayer(marker);
    });

    if (planeMarker) {
      planeMarker.setLatLng([currentAirportIdent ? allAirports.find(a => a.ident === currentAirportIdent).latitude_deg : 0,
                             currentAirportIdent ? allAirports.find(a => a.ident === currentAirportIdent).longitude_deg : 0]);
    }
  }

  async function fetchAirports() {
    try {
      const res = await fetch('/api/v1/airports');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      allAirports = data.airports || data;
      return allAirports;
    } catch (err) {
      console.error('Failed to fetch airports:', err);
      return [];
    }
  }

  async function fetchGames() {
    if (!playerKey) return [];
    try {
      const res = await fetch('/api/v1/games', {
        headers: { 'Authorization': `Bearer ${playerKey}` }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      console.error('Failed to fetch games:', err);
      return [];
    }
  }

  async function fetchGameState(gid) {
    if (!playerKey) return null;
    try {
      const res = await fetch(`/api/v1/games/${gid}`, {
        headers: { 'Authorization': `Bearer ${playerKey}` }
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      console.error('Failed to fetch game state:', err);
      return null;
    }
  }

  async function initMap() {
    const placeholder = document.getElementById('placeholder-fallback');
    const mapDiv = document.getElementById('map');
    const gameUI = document.getElementById('game-ui');

    try {
      map = L.map('map', {
        center: [60, 20],
        zoom: 4,
        zoomControl: true
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19
      }).addTo(map);

      markersCluster = L.markerClusterGroup({
        spiderfyOnMaxZoom: true,
        showCoverageOnHover: false,
        zoomToBoundsOnClick: true,
        maxClusterRadius: 80,
        iconCreateFunction: function(cluster) {
          const count = cluster.getChildCount();
          let size = 'small';
          if (count >= 100) size = 'large';
          else if (count >= 10) size = 'medium';
          return L.divIcon({
            html: `<div><span>${count}</span></div>`,
            className: `marker-cluster marker-cluster-${size}`,
            iconSize: size === 'small' ? [30, 30] : size === 'medium' ? [40, 40] : [50, 50]
          });
        }
      });

      map.addLayer(markersCluster);

      planeMarker = L.marker([0, 0], { icon: PLANE_ICON });
      planeMarker.addTo(map);

      await loadGameData();

      placeholder.style.display = 'none';
      mapDiv.style.display = 'block';
      gameUI.style.display = 'flex';

      map.invalidateSize();

      if (allAirports.length > 0) {
        const bounds = L.latLngBounds(allAirports.map(a => [a.latitude_deg, a.longitude_deg]));
        map.fitBounds(bounds.pad(0.05), { maxZoom: 5 });
      }

    } catch (err) {
      console.error('Failed to initialize map:', err);
      placeholder.style.display = 'flex';
      mapDiv.style.display = 'none';
      gameUI.style.display = 'none';
    }
  }

  async function loadGameData() {
    const urlParams = new URLSearchParams(window.location.search);
    const paramGameId = urlParams.get('game_id');

    if (paramGameId) {
      gameId = paramGameId;
    } else {
      const games = await fetchGames();
      if (games.length > 0) {
        gameId = games[0].id;
      }
    }

    if (gameId) {
      gameState = await fetchGameState(gameId);
      if (gameState) {
        currentAirportIdent = gameState.location_ident;
        airportAccess = {};
        (gameState.airport_access || []).forEach(a => {
          airportAccess[a.airport_ident] = a;
        });
        document.getElementById('game-info').textContent = `Game: ${gameState.name} (${gameState.game_id.slice(0,8)})`;
        document.getElementById('game-info').style.display = 'inline';
      }
    }

    await fetchAirports();

    if (currentAirportIdent) {
      const current = allAirports.find(a => a.ident === currentAirportIdent);
      if (current) {
        map.setView([current.latitude_deg, current.longitude_deg], 5);
        planeMarker.setLatLng([current.latitude_deg, current.longitude_deg]);
      }
    }

    renderAirportMarkers();
    updatePlaneInfo();
  }

  function init() {
    document.addEventListener('DOMContentLoaded', async () => {
      const statusEl = document.getElementById('status');
      try {
        const res = await fetch('/api/health');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        statusEl.textContent = `OK (${data.status})`;
      } catch (err) {
        statusEl.textContent = `Offline (${err.message})`;
      }

      const urlParams = new URLSearchParams(window.location.search);
      playerKey = urlParams.get('player_key') || localStorage.getItem('player_key');

      if (!playerKey) {
        statusEl.textContent += ' - No player key (add ?player_key=... or ?game_id=...)';
      }

      await initMap();
    });
  }

  return { init, haversineDistance };
})();

MapApp.init();