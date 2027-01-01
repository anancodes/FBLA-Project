"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const helper = require("./browser-helpers.cjs");
test.before(helper.start);
test.after(helper.stop);

test("header signup, open club creation, scoped attendance, and upcoming QR work on a phone", async t => {
  const p = await helper.page(t, { viewport: { width: 375, height: 812 } });
  await p.locator('.public-header [href="#signup"]').click();
  assert.equal(await p.locator("#signupForm").count(), 1);
  await p.getByRole("link", { name: "Open demo" }).click();
  await p.waitForSelector(".pv-sidebar");
  await p.evaluate(() => handlers.nav("manage"));
  await p.locator('[data-act="newClub"]').click();
  assert.equal(await p.locator('input[value="private"]').isChecked(), true);
  const open = p.locator('#clubForm [value="public"]');
  await open.check();
  assert.equal(await p.locator(".club-extra").isVisible(), false);
  await p.locator('#clubForm [type="submit"]').click();
  assert.equal(await p.locator("#cl-goal-toggle").count(), 0);
  await p.locator("#cl-name").fill("Open Garden");
  await p.locator("#cl-contact").fill("garden@example.org");
  await p.locator("#cl-about").fill("Volunteers grow fresh produce for our community.");
  await p.locator('#clubForm [type="submit"]').click();
  await p.locator('#clubForm [type="submit"]').click();
  const row = p.locator(".admin-club").filter({ hasText: "Open Garden" });
  await row.waitFor();
  assert.equal(await row.locator(".club-code,[data-act=rotateClubCode],[data-act=clubGoal]").count(), 0);
  const clubId = Number(await row.locator("[data-act=manageClub]").getAttribute("data-id"));
  assert.deepEqual(
    await p.evaluate(
      id => [clubById(id).req, !!state.clubCodes[id], clubsOf(currentUser().id).some(c => c.id === id)],
      clubId
    ),
    [null, false, false]
  );
  await p.evaluate(id => {
    const e = state.events.find(e => e.date > TODAY);
    for (const n of [8501, 8502, 8503]) {
      state.events.push({
        ...e,
        id: n,
        clubId: id,
        title: "Garden shift " + n,
        date: n === 8503 ? addDays(4) : addDays(-n + 8500),
      });
      state.regs.push({
        id: n + "_3",
        eventId: n,
        userId: 3,
        status: n === 8503 ? "registered" : "attended",
        hours: n === 8503 ? 0 : 2,
      });
    }
    const records = [
      ["registered", 4],
      ["no-show", 5],
      ["cancelled", 6],
      ["waitlist", 7],
    ];
    for (const [status, userId] of records)
      state.regs.push({ eventId: 8501, userId, id: "8501_" + userId, status, hours: 0 });
    state.regs.push({
      eventId: 8502,
      userId: "guest_9",
      id: "8502_guest",
      status: "attended",
      guestName: "Guest Gardner",
      guestEmail: "guest@example.org",
      hours: 1,
    });
    render();
  }, clubId);
  await row.getByRole("button", { name: "Volunteers" }).click();
  assert.equal(await p.locator(".scope-picker").getByText("Organization", { exact: true }).count(), 0);
  assert.equal(await p.locator("tbody tr").count(), 1);
  assert.doesNotMatch(await p.locator("tbody").textContent(), /Guest Gardner/);
  assert.match(await p.locator("main").textContent(), /5 total club hours/);
  const filter = p.locator("#v-q");
  await filter.fill("liam");
  assert.equal(await p.locator("tbody tr").count(), 1);
  assert.deepEqual(await p.locator("tbody tr td:not(:first-child)").allTextContents(), ["2", "4"]);
  await p.locator("#csv-organizer-email").check();
  assert.match(await p.evaluate(() => ui.csv.build()), /2,4,garden@example.org/);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await p.locator('.subtabs [data-v="events"]').click();
  const qr = p.locator('.admin-events [data-act=shareEvent][data-id="8503"]');
  await qr.click();
  const url = new URL(await p.locator("#share-link").inputValue());
  assert.equal(url.searchParams.get("sample"), "1");
  assert.equal(
    await p.evaluate(code => state.workspaceLinks[code].eventId, url.searchParams.get("shift")),
    8503
  );
  assert.equal(await p.locator("#modal .qr-code").count(), 1);
  await p.keyboard.press("Escape");
  await p.locator("[data-act=evtab][data-v=past]").click();
  assert.equal(await p.locator(".admin-events [data-act=shareEvent]").count(), 0);
  assert.equal(await p.locator(".admin-events [data-act=goCheckin]").count(), 2);
  await p.evaluate(() => {
    state.session.userId = 10;
    ui.tour = null;
    ui.find.q = "Open Garden";
    handlers.nav("find");
  });
  assert.equal(await p.locator('#open-shifts [data-act="signup"][data-id="8503"]').count(), 1);
  await p.locator('#open-shifts [data-act="moreInfo"][data-id="8503"]').click();
  assert.doesNotMatch(await p.locator("#modal").textContent(), /verified organizer/);
  assert.match(await p.locator("#modal").textContent(), /garden@example.org/);
});

test("hours downloads include only published organizer contacts on request", async t => {
  const p = await helper.page(t);
  await helper.signIn(p, 2);
  await p.evaluate(() => {
    state.org.contact = "staff@example.org";
    state.regs.push({
      eventId: state.events.find(e => !e.clubId).id,
      userId: 2,
      status: "attended",
      hours: 1,
    });
    handlers.nav("hours");
  });
  const csv = async () => {
    const download = p.waitForEvent("download");
    await p.locator('[data-act="csvDownload"]').click();
    return fs.readFile(await (await download).path(), "utf8");
  };
  assert.doesNotMatch(await csv(), /Organizer email|staff@example.org/);
  await p.locator("#csv-organizer-email").check();
  await p.evaluate(() => render());
  const report = await csv();
  assert.match(report, /Hours,Organizer email/);
  assert.match(report, /,staff@example.org/);
  assert.doesNotMatch(report, /dwhitfield@example.org/);
  assert.match(report, /Total,[\d.]+,\s*$/);
  await p.evaluate(() => handlers.nav("members"));
  assert.equal(await p.locator("#csv-organizer-email").isChecked(), false);
  await p.locator("#csv-organizer-email").check();
  const saved = p.waitForEvent("download");
  await p.locator('[data-act="clubCsvDownload"]').click();
  assert.match(
    await fs.readFile(await (await saved).path(), "utf8"),
    /Pending hours,Organizer email[\s\S]*,nhs@example.org/
  );
});

test("a fresh device can preview a built-in sample QR without entering personal data", async t => {
  const admin = await helper.page(t);
  // Keep the same-day example open even if the suite runs in the evening.
  const morning = new Date("2027-01-19T14:00:00Z");
  await admin.clock.setFixedTime(morning);
  await admin.reload();
  await admin.locator(".entry-links [href='#signup']").click();
  await admin.locator("[data-act=startDemo]").click();
  await admin.waitForSelector(".pv-sidebar");
  await admin.evaluate(() => handlers.nav("events"));
  const todayId = await admin.evaluate(() => state.events.find(e => e.date === TODAY && e.clubId === 2).id);
  const button = admin.locator('.admin-events [data-act=shareEvent][data-id="' + todayId + '"]');
  const title = await button.evaluate(el => eventById(asId(el.dataset.id)).title);
  await button.click();
  const link = await admin.locator("#share-link").inputValue();
  assert.ok(new URL(link).searchParams.get("example"));
  const phone = await helper.page(t, { viewport: { width: 360, height: 800 } });
  await phone.clock.setFixedTime(morning);
  await phone.goto(link);
  await phone.getByText(/Demo preview/).waitFor();
  assert.equal(await phone.locator("h1").textContent(), title);
  assert.equal(await phone.locator("#eventGuestForm").count(), 0);

  // A local title edit must never appear in a shareable sample URL.
  await admin.keyboard.press("Escape");
  await admin.evaluate(id => {
    eventById(id).title = "Local only";
  }, todayId);
  await button.click();
  const edited = await admin.locator("#share-link").inputValue();
  assert.equal(new URL(edited).searchParams.has("example"), false);
});

test("private club goals are optional, validated, reviewed and saved with the club", async t => {
  const p = await helper.page(t, { viewport: { width: 320, height: 640 } });
  await helper.signIn(p, 2);
  await p.evaluate(() => handlers.nav("manage"));
  await p.locator('[data-act="newClub"]').click();
  const next = p.locator("#clubForm button[type=submit]");
  await next.click();
  await p.fill("#cl-name", "Student Readers");
  await p.fill("#cl-contact", "readers@example.org");
  await p.fill("#cl-about", "Read with children at the library each month.");
  const toggle = p.locator("#cl-goal-toggle");
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await p.locator("#cl-hours").isVisible(), false);
  await toggle.check();
  await p.fill("#cl-hours", "12.1");
  await p.fill("#cl-label", "Fall term");
  await p.fill("#cl-start", "2027-09-01");
  await p.fill("#cl-end", "2027-08-31");
  await next.click();
  assert.match(await p.locator("#e-reqHours").textContent(), /quarter/);
  assert.match(await p.locator("#e-end").textContent(), /after/);
  await p.fill("#cl-hours", "12.5");
  await p.fill("#cl-end", "2027-12-01");
  await next.click();
  assert.match(await p.locator(".club-review").textContent(), /12.5 hours per member/);
  await p.getByRole("button", { name: "Back", exact: true }).click();
  assert.equal(await toggle.isChecked(), true);
  assert.equal(await p.locator("#cl-hours").inputValue(), "12.5");
  assert.equal(await p.locator(".modal").evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await next.click();
  await next.click();
  assert.deepEqual(await p.evaluate(() => state.clubs.find(c => c.name === "Student Readers")?.req), {
    hours: 12.5,
    label: "Fall term",
    start: "2027-09-01",
    end: "2027-12-01",
  });
});

test("a failed file download releases the object URL and offers the CSV copy fallback", async t => {
  const page = await helper.page(t);
  const result = await page.evaluate(async () => {
    let revoked = false;
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = url => {
      revoked = true;
      revoke(url);
    };
    HTMLAnchorElement.prototype.click = () => {
      throw new Error("Download blocked");
    };
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    const before = document.links.length;
    downloadCSV("records.csv", "Activity,Hours");
    const cleanup = await new Promise(resolve => {
      setTimeout(() => resolve(revoked && document.links.length === before), 1700);
    });
    return { cleanup, text: document.querySelector("#csvbox")?.value };
  });
  assert.deepEqual(result, { cleanup: true, text: "Activity,Hours" });
});
