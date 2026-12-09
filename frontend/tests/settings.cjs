const assert = require("node:assert/strict");
const path = require("node:path");
const http = require("node:http");
const fs = require("node:fs/promises");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

(async () => {
  const root = path.resolve(__dirname, "..");
  const files = new Set(["index.html", "styles.css", "world.svg", "app.js", "settings.js", "game-data.js", "routes.js", "airport-jobs.js", "history.js"]);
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

    await page.addInitScript(() => localStorage.setItem("plane-survival.account.v1", JSON.stringify({
      username: "Pilot", playerKey: "old-key"
    })));

    await page.route("**/api/account/me", route => route.fulfill({ json: {
      username: "Pilot", display_name: "Test Pilot", is_local: false,
      created_at: "2025-01-02T00:00:00", last_login_at: "2025-06-01T00:00:00",
      key_rotated_at: null,
      stats: { games: 4, games_won: 2, games_lost: 1, games_active: 1, total_distance_km: 1234.5,
        total_flight_time: 300, total_income: 9000, best_reputation: 70 }
    } }));

    let rotated = false;
    await page.route("**/api/account/rotate_key", route => {
      assert.equal(route.request().headers().authorization, "Bearer old-key");
      rotated = true;
      return route.fulfill({ json: { username: "Pilot", plain_key: "new-key", rotated_at: "2025-06-02T00:00:00" } });
    });
    await page.route("**/api/v1/games?*", route => route.fulfill({ json: [] }));
    await page.route("**/api/v1/games", route => route.fulfill({ json: [] }));

    await page.goto("http://127.0.0.1:" + server.address().port);

    // The Settings menu row opens the settings screen.
    await page.locator("#open-settings").click();
    await page.locator("#settings").waitFor();
    assert.equal(await page.locator("#settings-pilot-name").innerText(), "@Pilot");
    assert.equal(await page.locator("#settings-version").innerText(), "Version 1.0.0");

    // Pilot profile loads live stats from /api/account/me.
    await page.locator("#settings-pilot-open").click();
    await page.locator("#pilot-content").waitFor();
    assert.equal(await page.locator("#pilot-card-handle").innerText(), "@Pilot");
    assert.match(await page.locator("#pilot-stats").innerText(), /4Flights/);
    assert.match(await page.locator("#pilot-stats").innerText(), /2Won/);
    assert.equal(await page.locator("#pilot-key-rotated").innerText(), "Original key");

    // Back returns to settings (not home) from the profile.
    await page.locator("#back").click();
    await page.locator("#settings").waitFor();

    // Regenerating replaces the stored key and shows it once.
    page.once("dialog", dialog => dialog.accept());
    await page.locator("#regenerate-key").click();
    await page.locator("#recovery-key-dialog").waitFor();
    assert(rotated);
    assert.equal(await page.locator("#recovery-title").innerText(), "New recovery key");
    assert.equal(await page.locator("#recovery-key-value").innerText(), "new-key");
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("plane-survival.account.v1")));
    assert.equal(stored.playerKey, "new-key");

    // Done keeps the pilot on Settings.
    await page.locator("#recovery-continue").click();
    assert(await page.locator("#settings").isVisible());

    assert.deepEqual(errors, []);
    console.log("Settings checks passed.");
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
