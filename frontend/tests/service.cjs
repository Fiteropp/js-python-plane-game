const assert = require("node:assert/strict");
const path = require("node:path");
const http = require("node:http");
const fs = require("node:fs/promises");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

(async () => {
  const root = path.resolve(__dirname, "..");
  const files = new Set(["index.html", "styles.css", "world.svg", "app.js", "game-data.js", "routes.js",
    "airport-jobs.js", "history.js", "leaderboard.js", "aircraft-upgrades.js"]);
  const server = http.createServer(async (req, res) => {
    const name = req.url === "/" ? "index.html" : req.url.split("?")[0].slice(1);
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

    const makeFlight = ({ condition = 96, money = 1489 } = {}) => ({
      id: "flight-18", name: "Test pilot", location_ident: "EFHK", location_name: "Helsinki Vantaa",
      aircraft: { name: "Cessna 208B Grand Caravan", manufacturer: "Cessna" },
      plane: { fuel: 640, fuel_capacity: 1000, condition_pct: condition, cargo_capacity: 32,
        speed_kmh: 340, fuel_burn_per_km: 0.42, status: "active", upgrade_slots: 3 },
      market: { buy_price: 1.3, sell_price: 0.9 },
      reputation: 45, money, status: "active", game_time: 0, state_version: 2, airport_access: []
    });
    let currentFlight = makeFlight();
    await page.addInitScript(() => localStorage.setItem("plane-survival.account.v1", JSON.stringify({
      username: "TestPilot", playerKey: "test-recovery-key" })));
    await page.route("**/api/airports", r => r.fulfill({ json: { airports: [
      { ident: "EFHK", name: "Helsinki Vantaa", latitude_deg: 60.31, longitude_deg: 24.96, is_active: 1 } ] } }));
    await page.route("**/api/v1/games**", r => r.request().method() === "POST"
      ? r.fulfill({ status: 201, json: currentFlight })
      : r.fulfill({ json: [{ id: "flight-18", status: "active" }] }));
    await page.route("**/api/v1/games/flight-18", r => r.fulfill({ json: currentFlight }));
    await page.route("**/api/v1/games/flight-18/routes", r => r.fulfill({ json: { state_version: 2, routes: [] } }));

    await page.goto("http://127.0.0.1:" + server.address().port);
    await click("play");
    await click("new");
    await page.locator("#game").waitFor();
    await click("service");
    await page.locator("#service-dialog[open]").waitFor();

    // Condition meter + status pill.
    assert.equal(await page.locator("#service-condition").innerText(), "96");
    assert.equal(await page.locator("#service-status").innerText(), "Good");

    // Standard is selected by default (index 1).
    assert.equal(await page.locator("#service-level-name").innerText(), "Standard");
    assert.equal(await page.locator('.service-level-labels [data-level="1"]').getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#service-cost").innerText(), "$420.00");
    assert.equal(await page.locator("#service-projected-condition").innerText(), "98%");
    assert.equal(await page.locator("#confirm-service").innerText(), "Book Standard Service · $420.00");

    // Choosing "Full overhaul" restores to 100% and reprices.
    await page.locator('.service-level-labels [data-level="2"]').click();
    assert.match(await page.locator("#service-level-name").innerText(), /Full overhaul/);
    assert.equal(await page.locator("#service-projected-condition").innerText(), "100%");
    assert.equal(await page.locator("#confirm-service").innerText(), "Book Full overhaul Service · $840.00");

    // Inspection costs a flat fee and leaves condition unchanged.
    await page.locator('.service-level-labels [data-level="0"]').click();
    assert.equal(await page.locator("#service-projected-condition").innerText(), "96%");
    assert.equal(await page.locator("#service-cost").innerText(), "$120.00");

    // Booking sends a service command with the chosen package and closes.
    let command;
    await page.route("**/api/v1/games/flight-18/commands", async route => {
      command = route.request().postDataJSON();
      currentFlight = makeFlight({ condition: 100, money: 1489 - 840 });
      return route.fulfill({ json: { state: currentFlight, result: { package: "full_overhaul", cost: 840, points: 4 } } });
    });
    await page.locator('.service-level-labels [data-level="2"]').click();
    await click("confirm-service");
    await page.locator("#service-dialog").waitFor({ state: "hidden" });
    assert.equal(command.type, "service");
    assert.equal(command.params.package, "full_overhaul");
    assert.equal(await page.locator("#plane-condition").innerText(), "Condition 100%");

    // Already-perfect aircraft cannot be serviced: confirm is disabled with a reason.
    await click("service");
    await page.locator("#service-dialog[open]").waitFor();
    await page.locator('.service-level-labels [data-level="1"]').click();
    assert.match(await page.locator("#service-error").innerText(), /perfect condition/);
    assert(await page.locator("#confirm-service").isDisabled());

    assert.equal(errors.length, 0, errors.join("\n"));
    console.log("Service tests passed.");
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
