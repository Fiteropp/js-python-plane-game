const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

(async () => {
  const root = path.resolve(__dirname, "..");
  const historyMode = process.argv.includes("--history");
  const server = http.createServer(async (req, res) => {
    const name = req.url === "/" ? "index.html" : req.url.slice(1);
    if (!["index.html", "app.js", "settings.js", "game-data.js", "routes.js", "airport-jobs.js", "aircraft-upgrades.js", "history.js", "leaderboard.js", "styles.css", "world.svg"].includes(name)) return res.writeHead(404).end();
    try {
      res.setHeader("Content-Type", name.endsWith("js") ? "text/javascript" : name.endsWith("css") ? "text/css" : name.endsWith("svg") ? "image/svg+xml" : "text/html");
      res.end(await fs.readFile(path.join(root, name)));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem("plane-survival.account.v1", JSON.stringify({ username: "Pilot", playerKey: "test-key" })));
    const flight = { id: "test-game", name: "Pilot", status: "active", state_version: 4, game_time: 58,
      location: { ident: "EETN", name: "Tallinn" }, aircraft: { name: "Cessna" }, money: 900,
      reputation: 20, fuel: 80, fuel_capacity: 180, aircraft_condition: 98.49,
      active_delivery: { origin: "EFHK", destination: "EETN", reward_money: 400, deadline_game_time: 58 } };
    flight.location_ident = flight.location.ident;
    flight.location_name = flight.location.name;
    flight.plane = { fuel: flight.fuel, fuel_capacity: flight.fuel_capacity, condition_pct: flight.aircraft_condition, speed_kmh: 220, fuel_burn_per_km: 0.1 };
    await page.route("**/api/v1/games/*/routes", route => route.fulfill({ json: { state_version: 4, routes: [] } }));
    let attempts = 0;
    let key;
    let hasGame = false;
    await page.route("**/api/v1/games", route => {
      assert.equal(route.request().headers().authorization, "Bearer test-key");
      if (route.request().method() === "GET") return route.fulfill({ json: hasGame ? [{ id: flight.id, status: flight.status }] : [] });
      attempts++;
      if (!historyMode) {
        const current = route.request().headers()["idempotency-key"];
        assert(current);
        if (key) assert.equal(current, key);
        key = current;
        if (attempts === 1) return route.abort();
      }
      hasGame = true;
      return route.fulfill({ status: 201, json: flight });
    });
    await page.route("**/api/v1/games/test-game", route => route.fulfill({ json: flight }));
    const receipt = version => ({ command_id: "command-" + version, state_version: version,
      type: "fly", game_time: version * 10, changes: { fuel: -15, condition_pct: -1.51 },
      events: [{ type: "arrived", airport: "EETN" },
        ...(version === 4 ? [{ type: "delivery_completed", delivery_id: "41", destination: "EETN",
          destination_name: "Tallinn", outcome: "late", paid_money: 200, reputation_delta: 0,
          cargo_slots_released: 2 }] : [])] });
    let pageFailed = false;
    let historyRequests = 0;
    await page.route("**/history?*", route => {
      assert.equal(route.request().headers().authorization, "Bearer test-key");
      historyRequests++;
      const after = Number(new URL(route.request().url()).searchParams.get("after_version"));
      if (after === 0) return route.fulfill({ json: { receipts: [receipt(2)], next_after_version: 2 } });
      if (pageFailed) return route.fulfill({ status: 503 });
      return route.fulfill({ json: { receipts: [receipt(3), receipt(4), receipt(3)], next_after_version: null } });
    });
    await page.goto("http://127.0.0.1:" + server.address().port);
    await page.locator("#play").click();
    assert(await page.locator("#continue").isDisabled());
    await page.locator("#new").click();
    if (!historyMode) {
      await page.getByText(/Failed to fetch/).waitFor();
      assert.equal(await page.evaluate(() => localStorage.getItem("plane-survival.recent-flight")), null);
      await page.reload();
      await page.locator("#play").click();
      await page.locator("#new").click();
    }
    await page.locator("#game").waitFor();
    assert.equal(await page.locator("#current-airport-name").innerText(), "Tallinn");
    if (historyMode) {
      pageFailed = true;
      await page.locator("#open-log").click();
      await page.locator("#history-more").waitFor();
      await page.locator("#history-more").click();
      await page.locator("#history-retry").waitFor();
      assert.equal(await page.locator("#history-entries li").count(), 1);
      pageFailed = false;
      await page.locator("#history-retry").click();
      await page.waitForFunction(() => document.querySelectorAll("#history-entries li").length === 3);
      assert(await page.locator("#history-more").isHidden());
      assert.match(await page.locator("#history-entries").innerText(), /fuel: -15/);
      assert.match(await page.locator("#history-entries").innerText(), /arrived/);
      assert.match(await page.locator("#history-entries").innerText(), /Delivery completed late.*2 slots released.*\+\$200/);
      const before = historyRequests;
      await page.locator("#history button").filter({ hasText: /^Back$/ }).click();
      await page.locator("#open-log").click();
      assert.equal(historyRequests, before);
      await page.keyboard.press("Escape");
      await page.evaluate(state => updatePanel({ ...fromServer(state), status: "won" }), flight);
      await page.locator("#result-log").click();
      await page.locator("#history").waitFor();
      await page.keyboard.press("Escape");
      assert(await page.locator("#game-result").isVisible());
      assert.equal(await page.evaluate(() => saved.flight.game_time), 58);
      await page.keyboard.press("Escape");
      await page.route("**/history?*", route => route.fulfill({ json: { receipts: [], next_after_version: null } }));
      await page.evaluate(state => updatePanel({ ...fromServer(state), id: "empty-game", state_version: 1 }), flight);
      await page.locator("#open-log").click();
      await page.locator("#history-status").filter({ hasText: "No confirmed actions yet." }).waitFor();
      assert.equal(await page.locator("#history-entries li").count(), 0);
      assert(await page.locator("#history-more").isHidden());
    } else {
      assert.match(await page.locator("#active-delivery").innerText(), /0 min remaining/);
      assert.equal(await page.locator("#jobs-status-label").innerText(), "No jobs available");
      await page.evaluate(state => updatePanel(fromServer({
        ...state, active_delivery: null, delivery_offer_count: 2,
      })), flight);
      assert.equal(await page.locator("#jobs-status-label").innerText(), "2 jobs available");
      assert.equal(await page.locator("#jobs-status-dot").evaluate(dot => dot.classList.contains("inactive")), false);
      assert.equal(await page.locator("#active-delivery").innerText(), "No active deliveries.");
      assert.equal(await page.evaluate(() => localStorage.getItem("plane-survival.pending-game:Pilot")), null);
      await page.reload();
      await page.locator("#play").click();
      await page.locator("#continue").click();
      await page.locator("#game").waitFor();
      assert.match(await page.locator("#active-delivery").innerText(), /Payment \$400/);
      assert.deepEqual(await page.evaluate(() => saved.flight.active_deliveries), [flight.active_delivery]);
      const cached = await page.evaluate(() => JSON.parse(localStorage.getItem("plane-survival.recent-flight")).flight);
      await page.locator("#pause").click();
      await page.locator("#main-menu").click();
      await page.locator("#play").click();
      await page.route("**/api/v1/games/test-game", route => route.fulfill({ json: { id: "broken" } }));
      await page.locator("#continue").click();
      await page.getByText("Incomplete flight data from the server.").waitFor();
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("plane-survival.recent-flight")).flight), cached);
      await page.route("**/api/v1/games", route => route.fulfill({ status: 404 }));
      await page.locator("#new").click();
      await page.getByText("Request failed (HTTP 404).").waitFor();
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("plane-survival.recent-flight")).flight), cached);

      // The game list is scoped to the signed-in pilot and account mismatches
      // are rejected, never silently treated as another pilot.
      const listed = [];
      await page.route("**/api/v1/games?*", route => {
        listed.push(new URL(route.request().url()).searchParams.get("username"));
        return route.fulfill({ json: [] });
      });
      await page.evaluate(() => resumeFlight({ silent: true }));
      assert.deepEqual(listed, ["Pilot"]);
      await page.route("**/api/account/verify_key", route => {
        assert.equal(route.request().postDataJSON().username, "Someone");
        return route.fulfill({ json: { username: "Pilot", status: "verified" } });
      });
      await assert.rejects(
        page.evaluate(() => verifyPlayerKey("test-key", "Someone")),
        /belongs to @Pilot, not @Someone/
      );
      assert.equal(await page.evaluate(() => readAccount().username), "Pilot");

      // The last-played game wins over updated_at ordering from the server.
      await page.evaluate(() => {
        localStorage.setItem("plane-survival.current-game.v1:Pilot", "played-game");
      });
      await page.route("**/api/v1/games?*", route => route.fulfill({ json: [
        { id: "background-touched", status: "active" },
        { id: "played-game", status: "active" }
      ] }));
      await page.route("**/api/v1/games/played-game", route =>
        route.fulfill({ json: { ...flight, id: "played-game" } }));
      assert.equal(await page.evaluate(() => resumeFlight().then(result => result.flight.id)), "played-game");

      // Signing out returns to the home screen and forgets the session.
      await page.evaluate(() => {
        window.confirm = () => true;
        signOut();
      });
      assert.equal(await page.evaluate(() => readAccount()), null);
    }
    assert.deepEqual(errors, []);
    console.log( "Integration checks passed." );
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error( error ); process.exitCode = 1; });
