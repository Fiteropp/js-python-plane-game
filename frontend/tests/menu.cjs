const assert = require("node:assert/strict");
const path = require("node:path");
const http = require("node:http");
const fs = require("node:fs/promises");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

(async () => {
  const root = path.resolve(__dirname, "..");
  const files = new Set(["index.html", "styles.css", "world.svg", "app.js", "game-data.js", "routes.js"]);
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
    const flight = { id: "flight-18", name: "Test pilot", location: { ident: "EFHK", name: "Helsinki Vantaa" },
      aircraft: { name: "Cessna 208" }, fuel: 64, fuel_capacity: 200, reputation: 45, money: 1489,
      aircraft_condition: 96, status: "active", game_time: 0, state_version: 2 };
    await page.route("**/api/airports", route => route.fulfill({ json: { airports: [
      { ident: "EFHK", name: "Helsinki Vantaa", latitude_deg: 60.3172, longitude_deg: 24.9633, is_active: 1 },
      { ident: "EETN", name: "Tallinn", latitude_deg: 59.4133, longitude_deg: 24.8328, is_active: 1 },
      { ident: "EVRA", name: "Riga", latitude_deg: 56.9236, longitude_deg: 23.9711, is_active: 0 }
    ] } }));
    await page.goto("http://127.0.0.1:" + server.address().port);
    await click("play");
    assert(await page.locator("#continue").isDisabled());
    await click("new");
    await page.locator("#game").waitFor();
    assert.match(await page.locator("#event").innerText(), /Local save/);
    assert(await page.locator("#fly").isDisabled());
    await page.getByText(/Riga.*closed to flights/).waitFor();
    await page.selectOption("#destination", "EETN");
    assert.match(await page.locator("#route-details").innerText(), /Estimated fuel: .* L/);
    await click("jobs");
    await page.getByText("Deliveries · EFHK").waitFor();
    await page.keyboard.press("Escape");
    await click("market");
    await page.getByText("Fuel trading · EFHK").waitFor();
    await page.keyboard.press("Escape");
    await click("fly");
    assert.equal(await page.locator("#ident").innerText(), "EETN");
    assert.equal(await page.locator("#fuel").innerText(), "84.92 / 200 L");
    const localFlight = await page.evaluate(() => JSON.parse(localStorage.getItem("plane-survival.recent-flight")).flight);
    assert.equal(localFlight.game_time, 51);
    assert.equal(localFlight.aircraft_condition, 98.49);
    await click("pause");
    await click("resume");
    assert(!await page.locator("#menu").isVisible());
    await page.keyboard.press("Escape");
    await click("main-menu");
    await page.reload();
    await click("play");
    await click("continue");
    await page.locator("#game").waitFor();
    await click("pause");
    await click("main-menu");
    await click("play");
    await page.route("**/api/v1/games", route => {
      assert.equal(route.request().method(), "POST");
      return route.fulfill({ status: 201, json: flight });
    });
    await page.route("**/api/v1/games/*/routes", route => route.fulfill({ json: {
      state_version: 2, routes: [
        { destination_ident: "EETN", fuel_required: 15, distance_km: 101, blocked_by: [] },
        { destination_ident: "EVRA", fuel_required: 70, distance_km: 600, blocked_by: ["AIRPORT_LOCKED"], locked_until_game_time: 120 }
      ]
    } }));
    await click("new"); await page.locator("#game").waitFor();
    await page.getByText(/EVRA.*restricted until game minute 120.*only 64 L/).waitFor();
    assert(await page.locator('option[value="EVRA"]').isDisabled());
    assert.equal(await page.locator("#fuel").innerText(), "64 / 200 L");
    await click("pause");
    await click("main-menu");
    await click("play");
    await page.route("**/api/v1/games/flight-18", route => route.fulfill({ status: 503 }));
    await click("continue"); await page.getByText("Game server returned HTTP 503.").waitFor();
    await page.unroute("**/api/v1/games/flight-18");
    await page.route("**/api/v1/games/flight-18", route => route.fulfill({ json: { ...flight, fuel: 50 } }));
    await click("continue"); await page.locator("#game").waitFor();
    assert.equal(await page.locator("#fuel").innerText(), "50 / 200 L");
    let firstCommand;
    let attempts = 0;
    const landed = { ...flight, fuel: 35, aircraft_condition: 94.49, status: "active",
      location: { ident: "EETN", name: "Tallinn" }, game_time: 58, state_version: 3 };
    await page.route("**/api/v1/games/flight-18/commands", route => {
      const command = route.request().postDataJSON();
      assert.equal(command.type, "fly");
      assert.equal(command.expected_version, 2);
      assert.deepEqual(command.params, { destination_ident: "EETN" });
      attempts++;
      if (attempts === 1) {
        firstCommand = command;
        return route.abort();
      }
      assert.deepEqual(command, firstCommand);
      return route.fulfill({ json: { state: landed, result: {} } });
    });
    await page.selectOption("#destination", "EETN");
    await click("fly");
    await page.getByText(/Failed to fetch/).waitFor();
    assert.equal(await page.locator("#fuel").innerText(), "50 / 200 L");
    await click("fly");
    await page.getByText("Arrived at EETN", { exact: true }).waitFor();
    assert.equal(await page.locator("#fuel").innerText(), "35 / 200 L");
    assert.equal(await page.locator("#airport").innerText(), "Tallinn");
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("plane-survival.recent-flight")).flight), landed);
    assert.equal(attempts, 2);
    await page.unroute("**/api/v1/games/flight-18/commands");
    await page.route("**/api/v1/games/flight-18/commands", route => route.fulfill({
      status: 409, json: { code: "STALE_STATE", error: "The game has changed." }
    }));
    await page.selectOption("#destination", "EETN");
    await click("fly");
    await page.getByText("Game updated. Choose a destination again.").waitFor();
    assert.equal(await page.locator("#fuel").innerText(), "50 / 200 L");
    assert(await page.locator("#fly").isDisabled());
    await page.setViewportSize({ width: 320, height: 720 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log( "Menu tests passed." );
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error( error ); process.exitCode = 1; });
