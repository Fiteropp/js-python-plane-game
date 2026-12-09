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

    const makeFlight = (plane = {}, money = 1489) => ({
      id: "flight-18", name: "Test pilot", location_ident: "EFHK", location_name: "Helsinki Vantaa",
      aircraft: { name: "Cessna 208B Grand Caravan", manufacturer: "Cessna" },
      plane: { fuel: 640, fuel_capacity: 1000, condition_pct: 96, cargo_capacity: 32,
        speed_kmh: 340, fuel_burn_per_km: 0.42, status: "active", upgrade_slots: 3, ...plane },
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
    await click("refuel");
    await page.locator("#fuel-trade[open]").waitFor();

    // Current-fuel meter and percent pill reflect the loaded state.
    assert.equal(await page.locator("#current-fuel").innerText(), "640 / 1,000 L");
    assert.equal(await page.locator("#fuel-level-pct").innerText(), "64%");
    assert.equal(await page.locator("#refuel-max").innerText(), "Max 360 L");

    // "Full tank" fills the whole free capacity when affordable.
    await click("refuel-full");
    assert.equal(await page.locator("#fuel-quantity").inputValue(), "360");
    assert.equal(await page.locator("#fuel-quantity-exact").inputValue(), "360");
    assert.equal(await page.locator("#refuel-amount").innerText(), "360 L");
    assert.equal(await page.locator("#confirm-trade").innerText(), "Refuel 360 L · $468");
    assert(await page.locator("#refuel-full").isDisabled(), "Full tank disabled when already maxed");

    // The slider and the exact field stay in sync.
    await page.locator("#fuel-quantity").fill("120");
    assert.equal(await page.locator("#fuel-quantity-exact").inputValue(), "120");
    await page.locator("#fuel-quantity-exact").fill("50");
    assert.equal(await page.locator("#fuel-quantity").inputValue(), "50");
    assert.equal(await page.locator("#confirm-trade").innerText(), "Refuel 50 L · $65");

    // Switching to Sell clamps to the fuel actually loaded and relabels the quick action.
    await click("trade-sell");
    assert.equal(await page.locator("#refuel-max").innerText(), "Max 640 L");
    assert.equal(await page.locator("#refuel-full").innerText(), "Sell all");
    assert.equal(await page.locator("#confirm-trade").innerText(), "Sell 50 L · $45");
    await click("refuel-full");
    assert.equal(await page.locator("#fuel-quantity").inputValue(), "640");
    assert.equal(await page.locator("#confirm-trade").innerText(), "Sell 640 L · $576");
    await click("trade-buy");
    assert.equal(await page.locator("#fuel-quantity").inputValue(), "360", "re-clamped to buy max");

    // A full tank cannot buy more: full button disabled and confirm disabled.
    await page.locator("#fuel-trade").evaluate(d => d.close());
    currentFlight = makeFlight({ fuel: 1000 });
    await page.reload();
    await click("play");
    await click("continue");
    await page.locator("#game").waitFor();
    await click("refuel");
    await page.locator("#fuel-trade[open]").waitFor();
    assert.equal(await page.locator("#trade-status").innerText(), "The tank is full.");
    assert(await page.locator("#refuel-full").isDisabled());
    assert(await page.locator("#confirm-trade").isDisabled());

    // Purchasing sends a trade_fuel command and updates the balance.
    await page.locator("#fuel-trade").evaluate(d => d.close());
    currentFlight = makeFlight();
    await page.reload();
    await click("play");
    await click("continue");
    await page.locator("#game").waitFor();
    let command;
    await page.route("**/api/v1/games/flight-18/commands", async route => {
      command = route.request().postDataJSON();
      const next = makeFlight({ fuel: 1000 }, 1489 - 468);
      return route.fulfill({ json: { state: next, result: { direction: "buy", quantity: 360, total_price: 468 } } });
    });
    await click("refuel");
    await page.locator("#fuel-trade[open]").waitFor();
    await click("refuel-full");
    await click("confirm-trade");
    await page.locator("#fuel-trade").waitFor({ state: "hidden" });
    assert.equal(command.type, "trade_fuel");
    assert.deepEqual(command.params, { direction: "buy", litres: 360 });
    assert.equal(await page.locator("#fuel-value").innerText(), "1,000 / 1,000 L");

    assert.equal(errors.length, 0, errors.join("\n"));
    console.log("Refuel tests passed.");
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
