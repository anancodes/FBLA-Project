const test = require("node:test");
const assert = require("node:assert/strict");
const helper = require("./browser-helpers.cjs");
test.before(helper.start);
test.after(helper.stop);

test("a manager selects a recipient and the reminder appears in that member’s Inbox", async t => {
  const p = await helper.page(t, { viewport: { width: 390, height: 844 } });
  await helper.signIn(p, 1);
  await p.evaluate(() => {
    clubById(1).req = { hours: 20, label: "Current term", start: addDays(-10), end: addDays(10) };
  });
  await p.getByRole("button", { name: "More", exact: true }).click();
  await p.locator('.rail [data-v="news"]').click();
  await p.locator('.subtabs [data-v="hour-alerts"]').click();
  await p
    .locator(".alert-club-row")
    .filter({ hasText: "HOSA" })
    .getByRole("button", { name: "Review recipients" })
    .click();
  const dialog = p.getByRole("dialog", { name: "Review recipients" });
  const choices = dialog.getByRole("checkbox");
  assert.ok((await choices.count()) > 1);
  assert.match(await dialog.textContent(), /expected to date/);
  assert.match(await dialog.textContent(), /hrs awaiting approval/);
  for (const choice of await choices.all()) await choice.uncheck();
  const send = dialog.getByRole("button", { name: "Send reminders" });
  await send.click();
  await dialog.getByText("Choose at least one member.").waitFor();
  await dialog.getByRole("checkbox", { name: /Maya Chen/ }).check();
  assert.equal(await dialog.locator("output").textContent(), "1 selected");
  await send.click();
  const notices = await p.evaluate(() => state.notices.filter(row => row.kind === "hourReminder"));
  assert.deepEqual(
    notices.map(row => row.userId),
    [2]
  );
  assert.equal(notices[0].read, false);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await p.evaluate(() => {
    state.session.userId = 2;
    handlers.nav("news");
  });
  const reminder = p
    .locator("summary")
    .filter({ hasText: "Service hour reminder · HOSA – Future Health Professionals" });
  await reminder.click();
  await p.getByText(/The expected total today is 10 hours/).waitFor();
  assert.equal(await p.evaluate(() => state.notices.find(row => row.kind === "hourReminder").read), true);
});

test("monthly totals reconcile with approved entries", async t => {
  const p = await helper.page(t);
  await helper.signIn(p, 2);
  await p.locator('.rail [data-v="shifts"]').click();
  await p.locator('.subtabs [data-v="hours"]').click();
  await p.locator("#service-by-month summary").click();
  const monthly = await p
    .locator("#service-by-month tbody tr")
    .evaluateAll(rows => rows.reduce((n, tr) => n + Number(tr.lastElementChild.textContent), 0));
  assert.equal(monthly, await p.evaluate(() => userStats(currentUser().id).hours));
  await p.locator('.rail [data-v="profile"]').click();
  await p.getByRole("button", { name: "Sign out", exact: true }).click();
  await helper.signIn(p, 1);
  assert.equal(await p.locator('.rail [data-v="reports"]').count(), 0);
});
