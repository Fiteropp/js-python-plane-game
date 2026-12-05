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

  const ACCENT_BLUE = '#3688eb';
  const MARKER_STROKE = '#deddda';
  const MARKER_FILL = '#ffffff';

  function createAirportIcon(locked = false, isCurrent = false) {
    const size = isCurrent ? 24 : 18;
    const strokeWidth = isCurrent ? 2 : 1.5;
    const fill = locked ? '#f5f5f5' : MARKER_FILL;
    const stroke = locked ? '#bdbdbd' : MARKER_STROKE;
    const opacity = locked ? 0.6 : 1;

    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="opacity: ${opacity};">
        <circle cx="${size/2}" cy="${size/2}" r="${size/2 - strokeWidth/2}" 
                fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>
        ${isCurrent ? `<circle cx="${size/2}" cy="${size/2}" r="${size/2 - 4}" fill="${ACCENT_BLUE}"/>` : ''}
      </svg>
    `.trim();

    return L.divIcon({
      className: 'airport-marker-custom',
      html: svg,
      iconSize: [size, size],
      iconAnchor: [size/2, size/2],
      popupAnchor: [0, -size/2]
    });
  }

  function createPlaneIcon() {
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="11" fill="${ACCENT_BLUE}" opacity="0.15"/>
        <path d="M2.5 19h19l-5.5-6.5L12 4l5.5 6.5L21.5 19H2.5z" fill="${ACCENT_BLUE}"/>
      </svg>
    `.trim();

    return L.divIcon({
      className: 'plane-marker-custom',
      html: svg,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
      popupAnchor: [0, -14]
    });
  }

  function createClusterIcon(count) {
    let size = 'small';
    if (count >= 100) size = 'large';
    else if (count >= 10) size = 'medium';

    const dimensions = { small: 36, medium: 44, large: 52 };
    const d = dimensions[size];
    const fontSize = { small: 12, medium: 14, large: 16 }[size];

    return L.divIcon({
      html: `
        <div class="marker-cluster-${size}" style="
          width: ${d}px; height: ${d}px; border-radius: 50%;
          background: ${ACCENT_BLUE}; border: 2px solid white;
          display: flex; align-items: center; justify-content: center;
          box-shadow: 0 2px 8px rgba(54, 136, 235, 0.4);
          font-size: ${fontSize}px; font-weight: 600; color: white;
        ">${count}</div>
      `,
      className: 'marker-cluster-custom',
      iconSize: [d, d],
      iconAnchor: [d/2, d/2]
    });
  }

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

  function formatGameTime(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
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
      <div class="airport-popup" style="min-width: 200px; padding: 4px;">
        <strong style="font-size: 13px; color: #1a1a1a;">${airport.ident}</strong> 
        <span style="font-size: 12px; color: #6b6b6b;">${airport.name}</span><br>
        <span style="font-size: 11px; color: #6b6b6b;">Fuel Buy:</span> 
        <span style="font-size: 11px; font-weight: 500; color: #1a1a1a;">${airport.fuel_buy_price.toFixed(4)}</span> credits/L<br>
        <span style="font-size: 11px; color: #6b6b6b;">Fuel Sell:</span> 
        <span style="font-size: 11px; font-weight: 500; color: #1a1a1a;">${airport.fuel_sell_price.toFixed(4)}</span> credits/L
    `;
    if (locked && remaining !== null) {
      content += `<br><span style="font-size: 11px; color: #999;">🔒 Locked ${remaining} min</span>`;
    } else if (airport.ident === currentAirportIdent) {
      content += `<br><span style="font-size: 11px; font-weight: 500; color: ${ACCENT_BLUE};">✈ Current location</span>`;
    }
    content += '</div>';
    return content;
  }

  function generateCurvePoints(lat1, lon1, lat2, lon2, curveFactor = 0.3) {
    const midLat = (lat1 + lat2) / 2;
    const midLon = (lon1 + lon2) / 2;
    
    const dLat = lat2 - lat1;
    const dLon = lon2 - lon1;
    const distance = Math.sqrt(dLat * dLat + dLon * dLon);
    
    const perpLat = -dLon * curveFactor;
    const perpLon = dLat * curveFactor;
    
    const controlLat = midLat + perpLat * (distance / 10);
    const controlLon = midLon + perpLon * (distance / 10);
    
    const points = [];
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const lat = mt * mt * lat1 + 2 * mt * t * controlLat + t * t * lat2;
      const lon = mt * mt * lon1 + 2 * mt * t * controlLon + t * t * lon2;
      points.push([lat, lon]);
    }
    return points;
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

    const curvePoints = generateCurvePoints(
      current.latitude_deg, current.longitude_deg,
      airport.latitude_deg, airport.longitude_deg
    );

    routePolyline = L.polyline(curvePoints, {
      color: ACCENT_BLUE,
      weight: 2.5,
      opacity: 0.85,
      lineCap: 'round',
      lineJoin: 'round',
      dashArray: '8, 6',
      dashOffset: 0
    }).addTo(map);

    const animDash = () => {
      let offset = 0;
      const animate = () => {
        offset -= 0.5;
        if (routePolyline) {
          routePolyline.setStyle({ dashOffset: offset });
          requestAnimationFrame(animate);
        }
      };
      animate();
    };
    animDash();

    map.fitBounds(routePolyline.getBounds().pad(0.12), { maxZoom: 6 });
  }

  function updateHUD() {
    if (!gameState) return;
    
    const timeDisplay = document.getElementById('game-time-display');
    if (timeDisplay) {
      timeDisplay.textContent = formatGameTime(gameState.game_time || 0);
    }

    const speedDisplay = document.getElementById('game-speed-display');
    if (speedDisplay) {
      speedDisplay.textContent = '1x';
    }

    const gameNameDisplay = document.getElementById('game-name-display');
    if (gameNameDisplay && gameState.name) {
      gameNameDisplay.textContent = gameState.name;
      gameNameDisplay.style.display = 'inline';
    }
  }

  function updateAirportCard() {
    if (!gameState || !currentAirportIdent) return;

    const current = allAirports.find(a => a.ident === currentAirportIdent);
    if (!current) return;

    const plane = gameState.plane || {};
    const market = gameState.market || {};

    document.getElementById('current-airport-name').textContent = current.name;
    document.getElementById('current-airport-meta').textContent = `${current.ident} • ${current.latitude_deg.toFixed(4)}, ${current.longitude_deg.toFixed(4)}`;

    const jobsDot = document.getElementById('jobs-status-dot');
    const jobsLabel = document.getElementById('jobs-status-label');
    const hasDelivery = gameState.active_delivery !== null;
    if (jobsDot) {
      jobsDot.classList.toggle('inactive', !hasDelivery);
    }
    if (jobsLabel) {
      jobsLabel.textContent = hasDelivery ? 'Active delivery' : 'No jobs available';
    }

    document.getElementById('airport-fuel-price').textContent = `Buy ${market.buy_price?.toFixed(4) ?? '—'} / Sell ${market.sell_price?.toFixed(4) ?? '—'}`;
    
    const conditionPct = plane.condition_pct || 0;
    const repairCost = plane.repair_cost_per_point || 0;
    document.getElementById('airport-condition-price').textContent = `${conditionPct.toFixed(1)}% • ${repairCost.toFixed(2)}/pt`;
  }

  function updateFuelCard() {
    if (!gameState) return;
    const plane = gameState.plane || {};

    const fuel = plane.fuel || 0;
    const fuelCapacity = plane.fuel_capacity || 0;
    const fuelPct = fuelCapacity > 0 ? (fuel / fuelCapacity * 100) : 0;
    const fuelBurn = plane.fuel_burn_per_km || 0;
    const range = fuelBurn > 0 ? (fuel / fuelBurn) : 0;

    document.getElementById('fuel-current').textContent = fuel.toFixed(1);
    document.getElementById('fuel-capacity').textContent = `/ ${fuelCapacity.toFixed(1)} L`;
    document.getElementById('fuel-fill').style.width = `${Math.min(100, fuelPct)}%`;
    document.getElementById('fuel-range').textContent = `Range: ${Math.round(range)} km`;
    document.getElementById('fuel-burn').textContent = `Burn: ${fuelBurn.toFixed(4)} L/km`;
  }

  function updatePlaneCard() {
    if (!gameState) return;
    const plane = gameState.plane || {};

    document.getElementById('plane-name').textContent = plane.name || '—';
    document.getElementById('plane-model').textContent = plane.model || '—';

    const conditionPct = plane.condition_pct || 0;
    document.getElementById('durability-fill').style.width = `${Math.min(100, conditionPct)}%`;
  }

  function updatePlayerCard() {
    if (!gameState) return;

    document.getElementById('player-level').textContent = Math.max(1, Math.floor((gameState.reputation || 0) / 10) + 1);
    document.getElementById('player-reputation').textContent = gameState.reputation || 0;
    document.getElementById('reputation-fill').style.width = `${Math.min(100, gameState.reputation || 0)}%`;
    document.getElementById('player-balance').textContent = (gameState.money || 0).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' cr';
  }

  function updateAllUI() {
    updateHUD();
    updateAirportCard();
    updateFuelCard();
    updatePlaneCard();
    updatePlayerCard();
  }

  function renderAirportMarkers() {
    if (!markersCluster) return;

    markersCluster.clearLayers();
    airportMarkers = {};

    allAirports.forEach(airport => {
      if (airport.ident === currentAirportIdent) return;

      const locked = isAirportLocked(airport.ident);
      const icon = createAirportIcon(locked, false);

      const marker = L.marker([airport.latitude_deg, airport.longitude_deg], {
        icon: icon,
        title: `${airport.ident} - ${airport.name}`,
        riseOnHover: true,
        riseOffset: 500
      });

      marker.bindPopup(createAirportPopup(airport), {
        closeButton: false,
        className: 'custom-popup'
      });

      marker.on('click', () => onAirportClick(airport));
      marker.on('mouseover', () => {
        if (!locked && airport.ident !== currentAirportIdent) {
          marker.setIcon(createAirportIcon(false, true));
        }
      });
      marker.on('mouseout', () => {
        if (!locked && airport.ident !== currentAirportIdent) {
          marker.setIcon(createAirportIcon(locked, false));
        }
      });

      airportMarkers[airport.ident] = marker;
      markersCluster.addLayer(marker);
    });

    if (planeMarker && currentAirportIdent) {
      const current = allAirports.find(a => a.ident === currentAirportIdent);
      if (current) {
        planeMarker.setLatLng([current.latitude_deg, current.longitude_deg]);
        planeMarker.setOpacity(1);
      }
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
        zoomControl: true,
        preferCanvas: true
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19
      }).addTo(map);

      markersCluster = L.markerClusterGroup({
        spiderfyOnMaxZoom: true,
        showCoverageOnHover: false,
        zoomToBoundsOnClick: true,
        maxClusterRadius: 60,
        chunkedLoading: true,
        iconCreateFunction: function(cluster) {
          return createClusterIcon(cluster.getChildCount());
        }
      });

      map.addLayer(markersCluster);

      planeMarker = L.marker([0, 0], { icon: createPlaneIcon(), opacity: 0 });
      planeMarker.addTo(map);

      await loadGameData();

      placeholder.style.display = 'none';
      mapDiv.style.display = 'block';
      gameUI.style.display = 'grid';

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
      }
    }

    await fetchAirports();

    if (currentAirportIdent) {
      const current = allAirports.find(a => a.ident === currentAirportIdent);
      if (current) {
        map.setView([current.latitude_deg, current.longitude_deg], 5);
        planeMarker.setLatLng([current.latitude_deg, current.longitude_deg]);
        planeMarker.setOpacity(1);
      }
    }

    renderAirportMarkers();
    updateAllUI();
  }

  function init() {
    document.addEventListener('DOMContentLoaded', async () => {
      const urlParams = new URLSearchParams(window.location.search);
      playerKey = urlParams.get('player_key') || localStorage.getItem('player_key');

      await initMap();
    });
  }

  return { init, haversineDistance };
})();

MapApp.init();