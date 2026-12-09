const assert = require("node:assert/strict");
const path = require("node:path");
const http = require("node:http");
const fs = require("node:fs/promises");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

(async () => {
  const root = path.resolve(__dirname, "..");
  const files = new Set(["index.html", "styles.css", "world.svg", "app.js", "settings.js", "game-data.js", "routes.js", "airport-jobs.js",
    "history.js", "leaderboard.js", "aircraft-upgrades.js"]);
  const server = http.createServer(async (req, res) => {
    const name = req.url === "/" ? "index.html" : req.url.slice(1);
    if (!files.has(name)) return res.writeHead(404).end();
    const mime = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
    res.setHeader("Content-Type", mime[name.split(".").pop()]);
    res.end(await fs.readFile(path.join(root, name)));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const click = id => page.locator("#" + id).click();
    const initial = {
      id: "flight-18", name: "Test pilot", location_ident: "EFHK", location_name: "Helsinki Vantaa",
      aircraft: { name: "Cessna 208", manufacturer: "Cessna" },
      plane: { fuel: 64, fuel_capacity: 200, condition_pct: 96, cargo_capacity: 250,
        speed_kmh: 220, fuel_burn_per_km: 0.1, status: "active" },
      reputation: 45, money: 1489, status: "active", game_time: 0, state_version: 2, airport_access: []
    };
    let currentFlight = initial;
    let hasFlight = false;
    let failNextGameRead = false;
    await page.addInitScript(() => localStorage.setItem("plane-survival.account.v1", JSON.stringify({
      username: "TestPilot", playerKey: "test-recovery-key"
    })));
    await page.route("**/api/airports", route => route.fulfill({ json: { airports: [
      { ident: "EFHK", name: "Helsinki Vantaa", latitude_deg: 60.3172, longitude_deg: 24.9633, is_active: 1 },
      { ident: "EETN", name: "Tallinn", latitude_deg: 59.4133, longitude_deg: 24.8328, is_active: 1 },
      { ident: "EVRA", name: "Riga", latitude_deg: 56.9236, longitude_deg: 23.9711, is_active: 0 }
    ] } }));
    await page.route("**/api/v1/games", route => {
      if (route.request().method() === "POST") {
        assert.equal(route.request().headers().authorization, "Bearer test-recovery-key");
        hasFlight = true;
        return route.fulfill({ status: 201, json: currentFlight });
      }
      return route.fulfill({ json: hasFlight ? [{ id: currentFlight.id, status: currentFlight.status }] : [] });
    });
    await page.route("**/api/v1/games/flight-18", route => {
      if (failNextGameRead) {
        failNextGameRead = false;
        return route.fulfill({ status: 503 });
      }
      return route.fulfill({ json: currentFlight });
    });
    await page.route("**/api/v1/games/flight-18/routes", route => {
      const routes = currentFlight.location_ident === "EFHK"
        ? [
            { destination_ident: "EETN", name: "Tallinn", fuel_required: 15, distance_km: 101, flight_minutes: 58, blocked_by: [] },
            { destination_ident: "EVRA", fuel_required: 70, distance_km: 600, flight_minutes: 140,
              blocked_by: ["AIRPORT_LOCKED", "INSUFFICIENT_FUEL"], locked_until_game_time: 120 }
          ]
        : [{ destination_ident: "EFHK", fuel_required: 15, distance_km: 101, flight_minutes: 58, blocked_by: [] }];
      return route.fulfill({ json: { state_version: currentFlight.state_version, routes } });
    });

    const unsafe = "<img src=x onerror=alert(1)>";
    const own = { rank: 6, display_name: "TestPilot", money: 100, reputation: 20,
      completed_deliveries: 1, is_current_player: true };
    const first = { ...own, rank: 1, display_name: unsafe, is_current_player: false };
    let moneyReads = 0;
    let slow;
    await page.route("**/api/leaderboard?*", async route => {
      assert.equal(route.request().headers().authorization, "Bearer test-recovery-key");
      const { searchParams } = new URL(route.request().url());
      const sort = searchParams.get("sort");
      const offset = Number(searchParams.get("offset"));
      if (sort === "money" && ++moneyReads === 1) return route.fulfill({ status: 503, json: { error: "Try again." } });
      if (sort === "reputation") { slow = route; return; }
      const result = sort === "deliveries" ? { entries: [], current_player: null, next_offset: null }
        : offset ? { entries: [own], current_player: own, next_offset: null }
          : { entries: [first], current_player: own, next_offset: 5 };
      return route.fulfill({ json: result });
    });
    await page.goto("http://127.0.0.1:" + server.address().port);
    await click("open-leaderboard");
    const leaderboard = page.locator("#leaderboard");
    await leaderboard.getByText(/Failed to load leaderboard/).waitFor();
    await click("leaderboard-retry");
    await leaderboard.getByText(unsafe, { exact: true }).waitFor();
    assert.equal(await leaderboard.locator("img").count(), 0);
    assert(await leaderboard.getByText("Your position").isVisible());
    assert.equal(await leaderboard.locator("#leaderboard-own .leaderboard-current").count(), 1);
    await click("leaderboard-next");
    await leaderboard.locator("#leaderboard-entries .leaderboard-current").waitFor();
    assert(await leaderboard.getByText("Your position").isHidden());
    await click("leaderboard-prev");
    await leaderboard.getByText(unsafe, { exact: true }).waitFor();
    const slowRequest = page.waitForRequest(request => request.url().includes("sort=reputation"));
    await leaderboard.getByRole("button", { name: "Reputation" }).click();
    await slowRequest;
    await leaderboard.getByText("Loading leaderboard…").waitFor();
    await leaderboard.getByRole("button", { name: "Deliveries" }).click();
    await leaderboard.getByText("No leaderboard entries yet.").waitFor();
    await slow.fulfill({ json: { entries: [{ ...first, display_name: "Stale ranking" }],
      current_player: null, next_offset: null } }).catch(() => {});
    assert(await leaderboard.getByText("No leaderboard entries yet.").isVisible());
    assert.equal(await leaderboard.getByText("Stale ranking").count(), 0);
    await page.keyboard.press("Escape");
    await leaderboard.waitFor({ state: "hidden" });
    assert(await page.locator("#play").isVisible());
    await page.reload();
    await click("open-leaderboard");
    await leaderboard.getByText(unsafe, { exact: true }).waitFor();
    await leaderboard.getByRole("button", { name: "Close Leaderboards" }).click();
    await leaderboard.waitFor({ state: "hidden" });
    await click("play");
    assert(await page.locator("#continue").isDisabled());
    await click("new");
    await page.locator("#game").waitFor();
    assert.equal(await page.locator("#fuel-value").innerText(), "64 / 200 L");
    await page.route("**/api/v1/games/flight-18/upgrades", route => route.fulfill({ json: {
      plane_id: "1", aircraft_name: "Cessna 208", balance: 1489, used_slots: 0, upgrade_slots: 2,
      state_version: 2, upgrades: [{ code: "tank", name: "Tank", description: "Extra capacity",
        level: 0, max_level: 2, price: 35000, can_purchase: false, reason: "Not enough credits for this upgrade.",
        stats: [{ label: "Fuel capacity", unit: "L", current: 200, next: 250 }] }]
    } }));
    await click("view-stats");
    await click("open-aircraft-upgrades");
    await page.locator("#upgrade-restriction").filter({ hasText: "Not enough credits" }).waitFor();
    assert.match(await page.locator("#upgrade-stats").innerText(), /200 → 250[\s\S]*L/);
    assert(await page.locator("#upgrade-review").isDisabled());
    await page.keyboard.press("Escape");
    assert(await page.locator("#aircraft-dialog").isVisible());
    await page.keyboard.press("Escape");
    let jobsReads = 0;
    await page.route("**/api/v1/games/flight-18/deliveries", route => {
      jobsReads++;
      if (jobsReads === 1) return route.fulfill({ status: 503, json: { error: "Delivery offers are unavailable." } });
      return route.fulfill({ json: {
        airport: { ident: "EFHK", name: "Helsinki Vantaa" }, game_time: 0,
        state_version: 2, cargo_capacity: 250, cargo_available: 1,
        offers: jobsReads === 2 ? [] : [{
          id: "1", origin: "EFHK", destination: "EETN", distance_km: 101, difficulty: "easy",
          expires_at_game_time: 120, time_limit: 118, reward_money: 350, reward_reputation: 1,
          total_weight_kg: 4, cargo: [{ name: "Cargo", quantity: 2, weight_kg: 2, cargo_size: 1 }]
        }]
      } });
    });
    await click("view-jobs");
    await page.locator("#jobs-status").filter({ hasText: "Could not load delivery offers." }).waitFor();
    await click("jobs-refresh");
    await page.locator("#jobs-status").filter({ hasText: "No delivery jobs are available" }).waitFor();
    assert(await page.locator("#jobs-accept").isHidden());
    await click("jobs-refresh");
    await page.locator("#jobs-accept-reason").filter({ hasText: "enough cargo space" }).waitFor();
    assert(await page.locator("#jobs-accept").isDisabled());
    await page.keyboard.press("Escape");
    await click("pause");
    await click("open-flights");
    await page.locator("#flight-dialog[open]").waitFor();
    assert(await page.locator('option[value="EVRA"]').isDisabled());
    await page.selectOption("#destination", "EETN");
    assert.match(await page.locator("#route-details").innerText(), /15 L fuel/);

    let firstCommand;
    let attempts = 0;
    const landed = {
      ...initial, location_ident: "EETN", location_name: "Tallinn",
      plane: { ...initial.plane, fuel: 35, condition_pct: 94.49 }, game_time: 58, state_version: 3
    };
    await page.route("**/api/v1/games/flight-18/commands", route => {
      const command = route.request().postDataJSON();
      assert.equal(command.type, "fly");
      assert.equal(route.request().headers().authorization, "Bearer test-recovery-key");
      attempts++;
      if (attempts === 1) {
        assert.equal(command.expected_version, 2);
        assert.deepEqual(command.params, { destination_ident: "EETN" });
        firstCommand = command;
        return route.abort();
      }
      if (attempts === 2) {
        assert.equal(command.expected_version, 2);
        assert.deepEqual(command.params, { destination_ident: "EETN" });
        assert.deepEqual(command, firstCommand);
        currentFlight = landed;
        return route.fulfill({ json: { state: landed, result: {} } });
      }
      assert.equal(command.expected_version, 4);
      assert.deepEqual(command.params, { destination_ident: "EFHK" });
      return route.fulfill({ status: 409, json: { code: "STALE_STATE", error: "The game has changed." } });
    });
    await click("fly");
    await page.getByText(/Failed to fetch/).waitFor();
    assert.equal(await page.locator("#fuel-value").innerText(), "64 / 200 L");
    await click("fly");
    await page.waitForFunction(() => document.getElementById("current-airport-name").textContent === "Tallinn");
    assert.equal(await page.locator("#fuel-value").innerText(), "35 / 200 L");
    assert.equal(await page.locator("#current-airport-name").innerText(), "Tallinn");
    const savedFlight = await page.evaluate(() => JSON.parse(localStorage.getItem("plane-survival.recent-flight")).flight);
    assert.equal(savedFlight.location.ident, "EETN");
    assert.equal(savedFlight.fuel, 35);
    assert.equal(savedFlight.aircraft_condition, 94.49);
    assert.equal(savedFlight.state_version, 3);
    assert.equal(attempts, 2);

    await click("pause");
    await click("resume");
    assert(!await page.locator("#menu").isVisible());
    await click("pause");
    await click("main-menu");
    await click("play");
    await page.locator("#start").waitFor();
    failNextGameRead = true;
    await click("continue");
    await page.getByText(/HTTP 503/).waitFor();
    currentFlight = { ...landed, plane: { ...landed.plane, fuel: 50 }, state_version: 4 };
    await click("continue");
    await page.locator("#game").waitFor();
    assert.equal(await page.locator("#fuel-value").innerText(), "50 / 200 L");
    await click("pause");
    await click("open-flights");
    await page.locator("#flight-dialog[open]").waitFor();
    await page.selectOption("#destination", "EFHK");
    await click("fly");
    await page.waitForFunction(() => !departing && document.getElementById("fly").disabled);
    assert.equal(await page.locator("#fuel-value").innerText(), "50 / 200 L");
    assert(await page.locator("#fly").isDisabled());

    await page.setViewportSize({ width: 320, height: 720 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log("Menu tests passed.");
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
