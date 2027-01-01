const test = require("node:test");
const assert = require("node:assert/strict");
const helper = require("./browser-helpers.cjs");
test.before(helper.start);
test.after(helper.stop);

const open = (page, route) => page.goto(new URL("/" + route, page.url()).href);
const futureEvent = page =>
  page.evaluate(
    () => state.events.find(event => event.date > TODAY && !event.clubId && spotsLeft(event) > 0).id
  );
async function shareEvent(page, id) {
  await page.locator('.rail a[data-v="manage"]').click();
  await page.locator('.subtabs [data-v="events"]').click();
  await page.evaluate(id => showEventPopup(id), id);
  await page.locator('#modal [data-act="shareEvent"]').click();
  return page.locator("#modal #share-link").inputValue();
}

test("retired standalone invitation links guide visitors without creating a guest profile or membership", async t => {
  const page = await helper.page(t);
  for (const query of ["?invite=DEMO7Q2M9PX4#join", "?join=HOSA-7K2PQM#join", "?coordinator=OLD#join"]) {
    await open(page, query);
    assert.equal(await page.locator("h1").textContent(), "Use an event link or club code");
    assert.equal(await page.locator("#eventGuestForm").count(), 0);
    assert.equal(await page.evaluate(() => currentUser()), null);
  }
});

test("a legacy event link books a guest with contact details and no club membership", async t => {
  const page = await helper.page(t),
    id = await futureEvent(page);
  await open(page, `?invite=DEMO7Q2M9PX4&event=${id}#join`);
  await page.locator("#eg-name").fill("Riley Guest");
  await page.locator('#eventGuestForm [type="submit"]').click();
  assert.match(await page.locator("#e-email").textContent(), /email/i);
  await page.locator("#eg-email").fill("riley@example.org");
  await page.locator('#eventGuestForm [type="submit"]').click();
  assert.match(await page.locator("#e-ageConfirmed").textContent(), /at least 13/);
  await page.locator("#eg-age").check();
  await page.locator("#eg-comments").fill("Coming by bus");
  assert.equal(await page.locator("#eg-waiver").count(), 0);
  await page.locator('#eventGuestForm [type="submit"]').click();
  assert.equal(await page.locator("h1").textContent(), "You’re signed up");
  const record = await page.evaluate(
    id => state.regs.find(r => r.eventId === id && r.guestEmail === "riley@example.org"),
    id
  );
  assert.equal(record.comments, "Coming by bus");
  assert.equal(await page.evaluate(() => currentUser()), null);
  assert.equal(await page.evaluate(uid => membershipsOf(uid).length, record.userId), 0);
});

test("a saved guest pass can still keep its existing hours when upgraded", async t => {
  const page = await helper.page(t);
  await page.evaluate(() => {
    const account = state.users.find(user => user.id === 2);
    Object.assign(account, { guest: true, email: "", toured: true });
    state.session.userId = account.id;
    save();
  });
  await open(page, "#profile");
  assert.match(await page.locator(".guest-save h2").textContent(), /Keep your hours/);
  const hours = await page.evaluate(
    () => state.hourLogs.filter(log => log.userId === currentUser().id).length
  );
  await page.locator("#gu-email").fill("riley@example.org");
  await page.locator("#gu-pass").fill("Service8");
  await page.locator("#gu-pass2").fill("Service8");
  await page.locator('#guestUpgradeForm [type="submit"]').click();
  assert.equal(await page.evaluate(() => currentUser().email), "riley@example.org");
  assert.equal(
    await page.evaluate(() => state.hourLogs.filter(log => log.userId === currentUser().id).length),
    hours
  );
  assert.equal(await page.locator("#guestUpgradeForm").count(), 0);
});

test("coordinators download an event QR and can turn off its link after a confirmed guest booking", async t => {
  const page = await helper.page(t);
  await helper.signIn(page, 1);
  const eventId = await futureEvent(page),
    link = await shareEvent(page, eventId);
  assert.match(link, /\?shift=[a-f0-9]{48}#join$/);
  assert.ok(await page.locator("#modal svg.qr-code path").getAttribute("d"));
  const download = page.waitForEvent("download");
  await page.locator('#modal [data-act="downloadQR"]').click();
  assert.match((await download).suggestedFilename(), /^altruit-qr-.*\.png$/);
  await page.locator('#modal [data-act="close"]').first().click();
  await page.locator('.rail [data-v="profile"]').click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.goto(link);
  await page.locator("#eg-name").fill("QR Guest");
  await page.locator("#eg-email").fill("qr-guest@example.org");
  await page.locator("#eg-age").check();
  assert.equal(await page.locator("#eg-waiver").count(), 0);
  await page.locator('#eventGuestForm [type="submit"]').click();
  assert.equal(await page.locator("h1").textContent(), "You’re signed up");
  await open(page, "#login");
  await helper.signIn(page, 1);
  assert.equal(await shareEvent(page, eventId), link);
  await page.locator('#modal [data-act="revokeEventLink"]').click();
  await page.getByRole("button", { name: "Turn off link", exact: true }).click();
  await page.locator('.rail [data-v="profile"]').click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.goto(link);
  assert.match(await page.locator('main [role="status"]').textContent(), /no longer available/);
  assert.ok(
    await page.evaluate(
      id => state.regs.some(r => r.eventId === id && r.guestEmail === "qr-guest@example.org"),
      eventId
    )
  );
});

test("event sign-up and retired link screens fit phones and pass accessibility checks in both themes", async t => {
  const page = await helper.page(t, { viewport: { width: 390, height: 844 } }),
    id = await futureEvent(page);
  for (const theme of ["light", "dark"]) {
    for (const route of ["?invite=DEMO7Q2M9PX4#join", `?invite=DEMO7Q2M9PX4&event=${id}#join`]) {
      await open(page, route);
      await page.evaluate(theme => {
        state.prefs.theme = theme;
        render();
      }, theme);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (!process.env.AXE_CORE_PATH) continue;
      await helper.loadAxe(page, process.env.AXE_CORE_PATH);
      const violations = await page.evaluate(
        async () =>
          (
            await window.axe.run(document, {
              runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
            })
          ).violations
      );
      assert.deepEqual(
        violations.map(issue => ({ id: issue.id, nodes: issue.nodes.map(node => node.target) })),
        [],
        theme
      );
    }
  }
});
