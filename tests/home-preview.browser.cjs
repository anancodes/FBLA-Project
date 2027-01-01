const test = require("node:test");
const assert = require("node:assert/strict");
const helper = require("./browser-helpers.cjs");
let axePath = process.env.AXE_CORE_PATH;
try {
  axePath ||= require.resolve("axe-core/axe.min.js");
} catch {}
test.before(helper.start);
test.after(helper.stop);

test("Home displays shared destinations and existing personal event records", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  assert.deepEqual(await p.locator('.rail [data-act="nav"]').evaluateAll(es => es.map(e => e.dataset.v)), [
    "dashboard",
    "find",
    "shifts",
    "clubs",
    "news",
    "manage",
    "profile",
  ]);
  assert.equal(await p.locator("#account-trigger,select").count(), 0);
  const expected = await p.evaluate(() =>
    userStats(currentUser().id)
      .upcoming.map(r => eventById(r.eventId))
      .sort(byDate)
      .slice(0, 3)
      .map(e => String(e.id))
  );
  assert.deepEqual(
    await p
      .locator('.pv-schedule .pv-shift [data-act="moreInfo"]')
      .evaluateAll(es => es.map(e => e.dataset.id)),
    expected
  );
});

test("View shift opens by keyboard, traps focus and returns to the same action after a redraw", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  const opener = p.locator('.pv-shift [data-act="moreInfo"]').first();
  const id = await opener.getAttribute("data-id");
  await opener.focus();
  await p.keyboard.press("Enter");
  assert.equal(await p.getByRole("dialog").getAttribute("aria-labelledby"), "modal-title");
  assert.equal(await p.locator("#app").evaluate(e => e.inert), true);
  await p.evaluate(() => render());
  const last = p.locator("#modal button").last();
  await last.focus();
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => document.activeElement === modalControls()[0]), true);
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#app").evaluate(e => e.inert), false);
  assert.deepEqual(
    await p.evaluate(() => [document.activeElement.dataset.act, document.activeElement.dataset.id]),
    ["moreInfo", id]
  );
});

test("Opportunities signup retains booking behavior and updates the Home count", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  const before = await p.evaluate(() => userStats(currentUser().id).upcoming.length);
  await p.locator('main [href="#find"]').click();
  const action = p.locator('#open-shifts [data-act="signup"]').first();
  const id = await action.getAttribute("data-id");
  await action.click();
  await p.getByRole("button", { name: "Confirm sign-up" }).click();
  assert.equal(await p.evaluate(id => myReg(currentUser().id, asId(id)).status, id), "registered");
  assert.equal(await p.evaluate(() => userStats(currentUser().id).upcoming.length), before + 1);
  assert.equal(await p.locator(`#open-shifts [data-act="signup"][data-id="${id}"]`).count(), 0);
  await p.locator(".rail [data-v=dashboard]").click();
  assert.match(await p.locator(".pv-scheduled-total").textContent(), new RegExp(`^${before + 1} upcoming`));
});

test("event distance names the saved ZIP and is omitted without a location", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => {
    currentUser().zip = "20001";
    ui.find.location = null;
    render();
  });
  await p.locator('.pv-shift [data-act="moreInfo"]').first().click();
  assert.match(await p.getByRole("dialog").textContent(), /mi from 20001/);
  await p.keyboard.press("Escape");
  await p.evaluate(() => {
    currentUser().location = null;
    currentUser().zip = "";
    render();
  });
  await p.locator('.pv-shift [data-act="moreInfo"]').first().click();
  assert.equal(await p.getByRole("dialog").getByText("Distance", { exact: true }).count(), 0);
});

test("display preferences open in a popover, survive redraws, and dismiss from outside", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  const trigger = p.locator("#display-trigger"),
    panel = p.locator("#display-settings-panel");
  const heading = p.locator("#page-title");
  const originalTop = await heading.evaluate(el => el.getBoundingClientRect().top);
  await trigger.focus();
  await p.keyboard.press("Enter");
  assert.equal(await trigger.getAttribute("aria-expanded"), "true");
  assert.equal(await p.locator("#display-settings-panel").isVisible(), true);
  assert.ok(
    (await panel.boundingBox()).x >= (await trigger.boundingBox()).x + (await trigger.boundingBox()).width,
    "The panel opens beside the sidebar trigger"
  );
  await p.locator('#display-settings-panel [data-act="setTheme"][data-v="dark"]').click();
  assert.equal(await p.locator("html").getAttribute("data-theme"), "dark");
  assert.equal(await trigger.getAttribute("aria-expanded"), "true");
  await p.locator('#display-settings-panel [data-act="contrast"]').click();
  assert.equal(await p.locator("body").evaluate(e => e.classList.contains("hc")), true);
  const before = await p.evaluate(() => state.prefs.font);
  await p.locator('#display-settings-panel [data-act="font"][data-v="2"]').click();
  assert.equal(await p.evaluate(() => state.prefs.font), before + 2);
  await p.keyboard.press("Escape");
  assert.equal(await panel.isVisible(), false);
  assert.equal(await p.evaluate(() => document.activeElement.id), "display-trigger");
  await p.evaluate(() => {
    state.prefs.font -= 2;
    applyPrefs();
  });
  await trigger.click();
  assert.equal(await heading.evaluate(el => el.getBoundingClientRect().top), originalTop);
  await heading.click();
  assert.equal(await panel.isVisible(), false);
  await trigger.click();
  await panel.getByRole("button", { name: "Close" }).click();
  assert.equal(await panel.isVisible(), false);
  assert.equal(await p.evaluate(() => document.activeElement.id), "display-trigger");
  await p.setViewportSize({ width: 390, height: 720 });
  await trigger.click();
  await panel.waitFor({ state: "visible" });
  assert.equal(
    await panel.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    }),
    true
  );
  await p.getByRole("button", { name: "More", exact: true }).click();
  await p.locator('.rail [data-v="news"]').click();
  assert.equal(await panel.isVisible(), false);
  assert.equal(await p.locator("h1").textContent(), "Inbox");
});

test("Open agenda stays consistent across profile, help and coordinator routes", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.locator('a[data-v="profile"]:visible').click();
  assert.equal(await p.locator("#profileForm").count(), 1);
  assert.equal(await p.locator("body.open-agenda").count(), 1);
  await p.locator('.rail [data-v="dashboard"]').click();
  assert.equal(await p.locator("body.open-agenda").count(), 1);
  await p.locator('.pv-utility[data-v="help"]').click();
  assert.equal(await p.locator("h1").textContent(), "Help");
  await p.evaluate(() => {
    state.session.userId = 1;
    ui.view = "dashboard";
    render();
  });
  assert.equal(await p.locator("body.open-agenda .pv-shell").count(), 1);
  assert.equal(await p.locator("h1").textContent(), "Welcome back, Jordan");
});

test("empty Home states provide direct actions and preserve accurate zero-hour progress", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => {
    const u = currentUser();
    u.skills = [];
    state.regs = state.regs.filter(r => r.userId !== u.id);
    state.hourLogs = state.hourLogs.filter(l => l.userId !== u.id);
    render();
  });
  assert.equal(await p.getByText("No upcoming shifts.", { exact: true }).count(), 1);
  assert.equal(await p.getByRole("link", { name: "Find opportunities", exact: true }).count(), 1);
  assert.equal(await p.getByRole("link", { name: "Add my skills" }).count(), 0);
  await p.evaluate(() => handlers.nav("dashboard"));
  assert.equal(await p.getByRole("progressbar").getAttribute("aria-valuenow"), "0");
});

test("Home, display settings and event dialogs fit small screens, large text and both themes", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  for (const [width, font, theme, hc] of [
    [1440, 15, "light", false],
    [1415, 15, "light", false],
    [1024, 15, "light", false],
    [768, 15, "light", false],
    [390, 15, "dark", false],
    [320, 21, "light", true],
  ]) {
    await p.setViewportSize({ width, height: 900 });
    await p.evaluate(
      ({ font, theme, hc }) => {
        state.prefs = { font, theme, hc };
        ui.view = "dashboard";
        render();
      },
      { font, theme, hc }
    );
    const more = p.getByRole("button", { name: "More", exact: true });
    if (width <= 720 && (await more.getAttribute("aria-expanded")) === "false") await more.click();
    for (const expanded of [false, true]) {
      if (expanded) await p.locator("#display-trigger").click();
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        `${width}px preferences ${expanded}`
      );
      assert.equal(
        await p.locator('a[data-v="profile"]:visible').count(),
        1,
        `${width}px Profile has one visible entry`
      );
      assert.ok(
        await p.locator(".rail").evaluate(nav => {
          const r = nav.getBoundingClientRect();
          return [...nav.querySelectorAll('[data-act="nav"]')]
            .filter(link => link.getClientRects().length)
            .every(b => {
              const x = b.getBoundingClientRect();
              return (
                x.left >= r.left - 1 &&
                x.right <= r.right + 1 &&
                x.top >= r.top - 1 &&
                x.bottom <= r.bottom + 1
              );
            });
        }),
        `${width}px all destinations are visible without horizontal scrolling`
      );
    }
    await p.keyboard.press("Escape");
    await p.locator('.pv-shift [data-act="moreInfo"]').first().click();
    assert.ok(
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      `${width}px dialog`
    );
    await p.keyboard.press("Escape");
  }
});

test("the new font loads locally without Google Fonts", async t => {
  const p = await helper.page(t);
  await p.route("**/fonts.googleapis.com/**", r => r.abort());
  await p.reload();
  await helper.signIn(p);
  await p.evaluate(() => document.fonts.ready);
  assert.ok(
    await p.evaluate(() => [...document.fonts].some(f => f.family === "Public Sans" && f.status === "loaded"))
  );
});

test(
  "expanded Home states pass accessibility checks in light and dark themes",
  { skip: !axePath },
  async t => {
    const p = await helper.page(t);
    await helper.signIn(p);
    await helper.loadAxe(p, axePath);
    const scan = async label =>
      assert.deepEqual(
        await p.evaluate(async () =>
          (await window.axe.run()).violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) }))
        ),
        [],
        label
      );
    for (const width of [1440, 390, 320])
      for (const theme of ["light", "dark"]) {
        await p.setViewportSize({ width, height: 1000 });
        await p.evaluate(theme => {
          state.prefs = { font: 15, theme, hc: false };
          render();
        }, theme);
        await scan(`${width}px ${theme} Home`);
        await p.locator("#display-trigger").click();
        await scan(`${width}px ${theme} preferences`);
        await p.keyboard.press("Escape");
        await p.locator('.pv-shift [data-act="moreInfo"]').first().click();
        await scan(`${width}px ${theme} event dialog`);
        await p.keyboard.press("Escape");
      }
  }
);

test("member club subtabs keep escaped names and fit the service ledger on small phones", async t => {
  const page = await helper.page(t, { viewport: { width: 320, height: 760 } });
  await helper.signIn(page);
  await page.evaluate(() => {
    clubById(1).name = "Health <em>Service</em>";
    render();
  });
  await page.locator("#workspace-menu").click();
  await page.locator('.rail [data-v="clubs"]').click();
  const tab = page.locator('.subtabs [data-v="club-hours-1"]');
  assert.equal(await tab.locator(".subtab-short").textContent(), "HOSA Health <em>Service</em>");
  assert.equal(
    await page.getByRole("link", { name: "HOSA Health <em>Service</em>", exact: true }).count(),
    1
  );
  assert.equal(await tab.locator("em").count(), 0);
  await tab.click();
  assert.equal(await page.locator("h1").textContent(), "Health <em>Service</em> hours");
  assert.ok(await page.locator(".service-table tbody tr").count());
  assert.equal(
    await page
      .locator(".service-table")
      .evaluateAll(tables => tables.every(el => el.scrollWidth <= el.clientWidth)),
    true
  );
});

test("public search uses street-level points ahead of ZIP centers and shows the address once", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => {
    const user = currentUser(),
      origin = lookupZip("20001"),
      organizer = state.users.find(u => u.role === "coordinator" && u.verified);
    user.zip = origin.zip;
    const sameZIP = { city: origin.city, state: origin.st, zip: origin.zip };
    state.events = [
      {
        id: 90211,
        title: "Farther shift",
        date: addDays(2),
        address: { ...sameZIP, street: "200 Test Avenue" },
        addressPoint: offsetPoint(origin, 12, 0),
      },
      {
        id: 90212,
        title: "Closer shift",
        date: addDays(3),
        address: { ...sameZIP, street: "100 Test Avenue" },
        addressPoint: offsetPoint(origin, 0.6, 0),
      },
    ].map(event => ({
      ...event,
      location: EventAddress.display(event.address),
      zip: origin.zip,
      clubId: null,
      postedBy: organizer.id,
      start: "09:00",
      end: "11:00",
      slots: 10,
      skills: [],
      category: "Other",
      desc: "Help with setup.",
    }));
    ui.find.radius = "25";
    handlers.nav("find");
  });
  assert.deepEqual(await p.locator("#open-shifts h3").allTextContents(), ["Closer shift", "Farther shift"]);
  await p.getByRole("button", { name: "Closer shift", exact: true }).click();
  const location = await p.evaluate(() => addressOf(eventById(90212)));
  assert.equal(await p.locator("#modal").getByText(location, { exact: true }).count(), 1);
  await p.keyboard.press("Escape");
  const nearby = p.getByRole("switch", { name: "Filter by location" });
  await nearby.uncheck();
  assert.deepEqual(await p.locator("#open-shifts h3").allTextContents(), ["Farther shift", "Closer shift"]);
  await nearby.check();
  assert.equal(await p.locator("#open-shifts .shift-distance").count(), 2);
  await p.locator("#f-radius").selectOption("5");
  await p.locator('#findForm [type="submit"]').click();
  assert.deepEqual(await p.locator("#open-shifts h3").allTextContents(), ["Closer shift"]);
});
