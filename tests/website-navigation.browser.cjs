const test = require("node:test");
const assert = require("node:assert/strict");
const helper = require("./browser-helpers.cjs");
test.before(helper.start);
test.after(helper.stop);

test("website links retain the page through browser Back, Forward and refresh", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.locator('.rail a[data-v="shifts"]').click();
  assert.equal(new URL(p.url()).hash, "#shifts");
  await p.locator('.subtabs a[data-v="hours"]').click();
  assert.equal(new URL(p.url()).hash, "#hours");
  await p.goBack();
  await p.waitForFunction(() => ui.view === "shifts");
  assert.equal(await p.locator("h1").textContent(), "My Schedule");
  await p.goForward();
  await p.waitForFunction(() => ui.view === "hours");
  assert.equal(await p.locator("h1").textContent(), "My hours");
  await p.reload();
  assert.equal(await p.locator("h1").textContent(), "My hours");
  assert.match(await p.title(), /My hours/);
});

test("modified link clicks open the selected page in a new tab without navigating the original", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.context().route("**/js/firebase-config.js", r =>
    r.fulfill({
      contentType: "text/javascript",
      body: "window.FIREBASE_CONFIG={}; window.VH_OFFLINE_WORKBOOK=true;",
    })
  );
  await p.locator('.rail a[data-v="shifts"]').click();
  const opened = p.context().waitForEvent("page");
  await p.locator('.subtabs a[data-v="hours"]').click({ modifiers: ["Control"] });
  const tab = await opened;
  t.after(() => tab.close());
  await tab.waitForURL("**/#hours");
  await tab.waitForFunction(() => typeof currentUser === "function" && currentUser() && ui.view === "hours");
  assert.equal(new URL(tab.url()).hash, "#hours");
  assert.equal(await tab.locator("h1").textContent(), "My hours");
  assert.equal(await p.evaluate(() => ui.view), "shifts");
});

test("direct URLs enforce the same role restrictions and keep display settings available", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => {
    state.session.userId = state.users.find(u => u.role === "coordinator" && !u.verified).id;
    save();
    location.hash = "events";
  });
  await p.waitForFunction(() => ui.view === "dashboard");
  await p.reload();
  assert.equal(await p.locator("h1").textContent(), "Welcome back, Casey");
  assert.equal(new URL(p.url()).hash, "#dashboard");
  assert.equal(await p.locator('.rail [data-v="settings"]').count(), 0);
  await p.evaluate(() => {
    location.hash = "settings";
  });
  await p.waitForFunction(() => ui.view === "profile");
  await p.reload();
  assert.equal(await p.locator("h1").textContent(), "Profile");
  assert.equal(new URL(p.url()).hash, "#profile");
  await p.locator("#display-trigger").click();
  assert.equal(await p.locator("#display-settings-panel").isVisible(), true);
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#display-trigger").getAttribute("aria-expanded"), "false");
});

test("website form fields retain focused and invalid borders with their error messages", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.locator('a[data-v="profile"]:visible').click();
  const input = p.locator("#p-location");
  await input.fill("Atlantis under the sea");
  await p.locator('#profileForm [type="submit"]').click();
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  assert.match(await p.locator("#e-zip").textContent(), /5-digit/);
  assert.equal(await input.evaluate(e => getComputedStyle(e).borderTopColor), "rgb(163, 48, 42)");
  await input.fill("02108");
  await p.locator('#profileForm [type="submit"]').click();
  await input.focus();
  assert.notEqual(await input.getAttribute("aria-invalid"), "true");
  assert.equal(await input.evaluate(e => getComputedStyle(e).borderTopColor), "rgb(29, 79, 122)");
});
