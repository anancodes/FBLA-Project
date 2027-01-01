const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const helper = require("./browser-helpers.cjs");
let axePath = process.env.AXE_CORE_PATH;
try {
  axePath ||= require.resolve("axe-core/axe.min.js");
} catch {}
test.before(helper.start);
test.after(helper.stop);

test("Home prioritizes upcoming shifts and club events without duplicate attention content", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  assert.equal(await p.locator(".attention,.banner").count(), 0);
  assert.equal(await p.getByText("Events attended", { exact: true }).count(), 0);
  assert.equal(await p.getByRole("heading", { name: "Your next shifts" }).count(), 1);
  assert.equal(await p.getByRole("heading", { name: "Recommended for you" }).count(), 0);
  assert.equal(
    await p.locator(".pv-schedule .pv-shifts > li").count(),
    await p.evaluate(() => Math.min(3, userStats(currentUser().id).upcoming.length))
  );
  const goal = p.getByRole("progressbar", { name: "Personal service hour goal" });
  assert.equal(
    await goal.getAttribute("aria-valuetext"),
    await p.evaluate(
      () => `${fmtH(userStats(currentUser().id).hours)} of ${personalHourGoal(currentUser())} hours`
    )
  );
  assert.equal(await p.locator('.rail [data-v="manage"]').count(), 1);
  assert.equal(await p.locator('main [href="#find"]').count(), 1);
});

test("signup and search work with an optional ZIP code", async t => {
  const p = await helper.page(t);
  await p.locator('.landing-actions a[href="#signup"]').click();
  await p.locator("#su-name").fill("Alex Service");
  await p.locator("#su-email").fill("alex@example.org");
  for (const password of ["Short7", "nocapitals8", "NoNumbers"]) {
    await p.locator("#su-pass").fill(password);
    await p.locator("#su-pass2").fill(password);
    await p.locator('#signupForm [type="submit"]').click();
    assert.match(
      await p.locator("#e-password").textContent(),
      /8 characters, a number, and a capital letter/
    );
  }
  await p.locator("#su-pass").fill("Demo1234");
  await p.locator("#su-pass2").fill("Demo1234");
  assert.equal(await p.locator("#su-waiver").count(), 0);
  await p.locator('#signupForm [type="submit"]').click();
  assert.match(await p.locator("#e-ageConfirmed").textContent(), /at least 13/);
  await p.locator("#su-age").check();
  await p.locator('#signupForm [type="submit"]').click();
  await p.locator('[data-act="tourEnd"]').click();
  assert.equal(await p.evaluate(() => currentUser().zip), "");
  await p.locator('.rail [data-v="find"]').click();
  assert.equal(await p.locator("#f-location,#f-radius").count(), 2);
  await p.locator('#findForm [type="submit"]').click();
  assert.equal(await p.locator("#e-q").textContent(), "");
  await p.locator("#f-q").fill("food");
  await p.locator('#findForm [type="submit"]').click();
  assert.ok((await p.locator("#open-shifts > li").count()) > 0);
  assert.equal(await p.locator("#f-location,#f-radius").count(), 2);
  assert.equal(await p.locator("#f-cat").count(), 0);
  await p.locator("#f-q").fill("Food Pantry");
  await p.locator('#findForm [type="submit"]').click();
  assert.ok((await p.locator("#open-shifts > li").count()) > 0, "Cause names are still searchable");
  const nearby = p.getByRole("switch", { name: "Filter by location" });
  assert.equal(await nearby.isChecked(), false);
  await nearby.check();
  assert.equal(await p.evaluate(() => document.activeElement.id), "f-location");
  await p.locator('#findForm [type="submit"]').click();
  assert.match(await p.locator("#e-zip").textContent(), /5-digit/);
  await nearby.uncheck();
  assert.equal(await p.locator("#f-location").isVisible(), false);
});

test("ZIP selection validates input, enables nearby filters, and can be removed", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => handlers.nav("profile"));
  await p.locator("#p-location").fill("Atlantis under the sea");
  await p.locator('#profileForm [type="submit"]').click();
  assert.match(await p.locator("#e-zip").textContent(), /5-digit/);
  await p.locator("#p-location").fill("20001");
  await p.locator('#profileForm [type="submit"]').click();
  assert.equal(await p.evaluate(() => currentUser().zip), "20001");
  await p.locator('.rail [data-v="find"]').click();
  const location = p.getByRole("switch", { name: "Filter by location" });
  assert.equal(await location.isChecked(), true);
  await location.uncheck();
  assert.equal(await p.evaluate(() => searchOrigin()), null);
  await location.check();
  assert.equal(await p.evaluate(() => searchOrigin().zip), "20001");
  await p.locator("#f-radius").selectOption("5");
  await p.locator('#findForm [type="submit"]').click();
  assert.ok((await p.locator("#open-shifts > li").count()) > 0);
  assert.equal(
    await p.evaluate(() =>
      [...document.querySelectorAll("#open-shifts h3 button")].every(
        el => milesTo(eventById(asId(el.dataset.id)), searchOrigin()) <= 5
      )
    ),
    true
  );
  await p.locator("#f-location").fill("12");
  await p.locator('#findForm [type="submit"]').click();
  assert.match(await p.locator("#e-zip").textContent(), /Results still use ZIP 20001/);
  await p.locator("#f-location").fill("02108");
  await p.locator('#findForm [type="submit"]').click();
  assert.deepEqual(await p.evaluate(() => [searchOrigin().zip, currentUser().zip]), ["02108", "20001"]);
  await p.locator("#f-q").fill("No listing has this exact title");
  await p.locator('#findForm [type="submit"]').click();
  await p.getByRole("heading", { name: "No shifts match your filters" }).waitFor();
  await p.getByRole("button", { name: "Clear filters", exact: true }).click();
  assert.equal(await p.locator("#f-q").inputValue(), "");
  assert.equal(await location.isChecked(), false);
  assert.equal(await p.locator("#f-location").inputValue(), "");
  assert.deepEqual(await p.evaluate(() => [searchOrigin(), currentUser().zip, document.activeElement.id]), [
    null,
    "20001",
    "search-results",
  ]);
  assert.ok((await p.locator("#open-shifts > li").count()) > 0);
  await p.evaluate(() => handlers.nav("profile"));
  await p.locator("#p-location").fill("");
  await p.locator('#profileForm [type="submit"]').click();
  await p.locator('.rail [data-v="find"]').click();
  assert.equal(await p.locator("#f-location,#f-radius").count(), 2);
  assert.equal(await p.evaluate(() => userLocation(currentUser())), null);
});

test("live signup receives the optional ZIP without changing role or verification defaults", async t => {
  const p = await helper.page(t);
  await p.locator('.landing-actions a[href="#signup"]').click();
  await p.locator("#su-name").fill("Casey Student");
  await p.locator("#su-email").fill("casey.student@example.org");
  await p.locator("#su-pass").fill("Words with spaces & symbols 9");
  await p.locator("#su-pass2").fill("Words with spaces & symbols 9");
  assert.equal(await p.locator("#su-waiver").count(), 0);
  await p.locator("#signup-contact > summary").click();
  await p.locator("#su-location").fill("20001");
  await p.evaluate(() => {
    Cloud.enabled = Cloud.ready = true;
    Cloud.signup = async profile => {
      window.capturedSignup = profile;
    };
  });
  await p.locator("#su-age").check();
  await p.locator('#signupForm [type="submit"]').click();
  const result = await p.evaluate(() => window.capturedSignup);
  assert.equal(result.waiverAt, undefined);
  assert.equal(result.ageConfirmed, true);
  assert.equal("role" in result, false);
  assert.equal(result.verified, false);
  assert.equal(result.zip, "20001");
  assert.equal("admin" in result, false);
});

test("Opportunities lists only eligible shifts and moves a new registration to My schedule", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => {
    currentUser().zip = "";
    handlers.nav("find");
  });
  assert.equal(await p.locator("#findForm [role=switch]").count(), 1);
  assert.equal(await p.locator('[data-act="viewMode"]').count(), 0);
  const rows = p.locator("#open-shifts > li");
  assert.ok((await rows.count()) > 0);
  const ids = await rows
    .locator('[data-act="signup"]')
    .evaluateAll(nodes => nodes.map(node => asId(node.dataset.id)));
  const snapshots = await p.evaluate(
    ids =>
      ids.map(id => {
        const e = eventById(id),
          u = currentUser();
        return {
          eligible:
            spotsLeft(e) > 0 && !myReg(u.id, id) && !findClash(u.id, e) && canSeeEvent(e, u) && isVerified(e),
          desc: e.desc,
          place: e.location,
        };
      }),
    ids
  );
  assert.ok(snapshots.every(x => x.eligible));
  assert.equal(await rows.first().locator(".shift-description").textContent(), snapshots[0].desc);
  assert.equal(await rows.first().locator(".shift-place").textContent(), snapshots[0].place);
  const action = p.locator(`#open-shifts [data-act="signup"][data-id="${ids[0]}"]`);
  await action.focus();
  await p.keyboard.press("Enter");
  const dialog = p.getByRole("dialog", { name: "Sign up for this shift?" });
  assert.ok((await dialog.textContent()).includes(snapshots[0].place));
  await dialog.getByRole("button", { name: "Confirm sign-up" }).click();
  assert.equal(await action.count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement.id), "search-results");
  await p.locator('.rail [data-v="shifts"]').click();
  assert.equal(await p.locator(`#upcoming-shifts [data-act="moreInfo"][data-id="${ids[0]}"]`).count(), 1);
});

test("Opportunities exposes full shifts with room on their waitlist", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => {
    const event = state.events.find(e => !e.clubId && isVerified(e));
    state.events.push(
      {
        ...event,
        id: 99501,
        date: addDays(28),
        title: "Waitlist open",
        slots: 3,
        registeredCount: 3,
        waitlistCount: 2,
      },
      {
        ...event,
        id: 99502,
        date: addDays(29),
        title: "Waitlist full",
        slots: 3,
        registeredCount: 3,
        waitlistCount: 50,
      }
    );
    currentUser().zip = "";
    handlers.nav("find");
  });
  const list = p.getByRole("region", { name: /shift.*waitlist/i });
  const row = list.getByRole("listitem").filter({ hasText: "Waitlist open" });
  await row.getByRole("button", { name: "Join waitlist" }).click();
  assert.equal(await list.getByText("Waitlist full", { exact: true }).count(), 0);
  await p.locator("#confirm-action").click();
  assert.equal(await p.evaluate(() => myReg(currentUser().id, 99501)?.status), "waitlist");
});

test("schedule previews the last three shifts", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.locator('.rail [data-v="shifts"]').click();
  assert.deepEqual(await p.locator(".subtabs a").allTextContents(), ["Schedule", "My hours"]);
  const expected = await p.evaluate(
    () =>
      state.regs.filter(r => {
        const e = eventById(r.eventId);
        return (
          r.userId === currentUser().id &&
          e &&
          (eventHasEnded(e) || ["attended", "no-show"].includes(r.status))
        );
      }).length
  );
  assert.ok(expected > 3);
  assert.equal(await p.locator("[aria-labelledby=past-shifts-title] li").count(), 3);
  assert.ok((await p.locator("#upcoming-shifts .shift-when").count()) > 0);
});

test("compact cancellation can be dismissed without changing a volunteer’s sign-up", async t => {
  const p = await helper.page(t, { viewport: { width: 390, height: 844 } });
  await helper.signIn(p);
  await p.locator('.rail [data-v="shifts"]').click();
  const opener = p.locator('#upcoming-shifts [data-act="cancelShift"]').first();
  const id = await opener.getAttribute("data-id");
  const status = () => p.evaluate(id => state.regs.find(r => String(r.id) === id).status, id);
  await opener.click();
  const prompt = p.getByRole("dialog", { name: "Cancel your sign-up?" });
  assert.equal(await prompt.evaluate(el => el.classList.contains("confirm-compact")), true);
  assert.equal(await status(), "registered");
  await prompt.getByRole("button", { name: "Keep my spot" }).click();
  assert.equal(await prompt.isVisible(), false);
  assert.equal(
    await p
      .locator(`[data-act="cancelShift"][data-id="${id}"]`)
      .evaluate(el => el === document.activeElement),
    true
  );
  assert.equal(await status(), "registered");
  await opener.click();
  await prompt.getByRole("button", { name: "Cancel sign-up", exact: true }).click();
  assert.equal(await prompt.isVisible(), false);
  assert.equal(await status(), "cancelled");
});

test("hours displays recent service, older records, and a direct CSV for all service", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.locator('.rail [data-v="shifts"]').click();
  await p.locator('.subtabs [data-v="hours"]').click();
  const visible = await p.evaluate(() => {
    const uid = currentUser().id;
    return (
      state.regs.filter(reg => reg.userId === uid && reg.status === "attended" && eventById(reg.eventId))
        .length + outsideRows(uid).length
    );
  });
  assert.equal(await p.locator(".service-table tbody tr:visible").count(), Math.min(5, visible));
  assert.equal(await p.locator("#hours-expand").getAttribute("aria-expanded"), "false");
  assert.doesNotMatch(
    await p.locator("main").textContent(),
    /from approved outside service|listed separately/
  );
  assert.equal(await p.locator('[data-act="cert"],[data-act="print"],[data-act="csv"]').count(), 0);
  const exportButton = p.getByRole("button", { name: "Download CSV" });
  assert.equal(await exportButton.isVisible(), true);
  const downloadEvent = p.waitForEvent("download");
  await exportButton.click();
  const download = await downloadEvent,
    csv = await fs.readFile(await download.path(), "utf8");
  const expected = await p.evaluate(
    () =>
      state.regs.filter(r => r.userId === currentUser().id && r.status === "attended").length +
      outsideRows(currentUser().id).length
  );
  assert.equal(csv.split("\n").length, expected + 2);
  assert.match(csv, /outside service/);
  assert.match(csv, /Total/);
  if (visible > 5) await p.locator("#hours-expand").click();
  assert.equal(await p.locator(".service-table table").count(), 1);
  assert.equal(await p.locator(".service-table thead").count(), 1);
  assert.equal(
    await p.evaluate(() =>
      sum([...document.querySelectorAll(".service-table td.num")].map(td => Number(td.textContent)))
    ),
    await p.evaluate(() => userStats(currentUser().id).hours)
  );
  assert.equal(await p.locator(".service-table tbody tr:visible").count(), visible);
  await p.locator("#hours-expand").click();
  assert.equal(await p.locator(".service-table tbody tr").count(), 5);
  assert.equal(await p.evaluate(() => fmtH(1.25)), "1.25");
});

test("review offers one approval path per scope, excluding self approvals", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => {
    handlers.nav("review-hours");
    const sample = pendingClubReviews(ui.club).find(
      entry => entry.userId !== currentUser().id && membershipOf(ui.club, entry.userId)
    );
    state.hourLogs = [
      { ...sample, id: 995, userId: currentUser().id, name: currentUser().name },
      { ...sample, id: 996 },
    ];
    render();
  });
  const batches = p.locator('[data-act="approveHourBatch"]');
  assert.equal(await p.locator('[data-act="approveLog"]').count(), 1);
  assert.equal(await batches.count(), 0);
  await p.evaluate(() => {
    const [entry] = pendingClubReviews(ui.club).filter(log => log.userId !== currentUser().id);
    state.hourLogs.push({ ...entry, id: 998, activity: "Second entry" });
    render();
  });
  assert.equal(await batches.count(), 1);
  assert.ok(await batches.getAttribute("data-v"));
  await p.evaluate(() => {
    const users = new Set(pendingClubReviews(ui.club).map(log => log.userId));
    const { m } = clubReportRows(clubById(ui.club), true).find(({ m }) => !users.has(m.userId));
    state.hourLogs.push({ ...pendingClubReviews(ui.club)[0], userId: m.userId, name: m.name, id: 997 });
    render();
  });
  assert.equal(await batches.count(), 2);
  await p.getByRole("button", { name: "Approve all 3 entries" }).click();
  await p.getByRole("dialog", { name: "Approve all eligible member hours?" }).waitFor();
  await p.locator("#confirm-action").click();
  assert.equal(
    await p.evaluate(() => pendingClubReviews(ui.club).every(log => log.userId === currentUser().id)),
    true
  );
});

test("officer approvals appear in Admin and persist through updates", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.locator('.rail [data-v="clubs"]').click();
  assert.equal(await p.locator('.subtabs [data-v="manage"]').count(), 0);
  await p.locator('.rail [data-v="manage"]').click();
  await p.locator('.subtabs [data-v="review-hours"]').click();
  assert.equal(await p.locator(".hour-review-list").count(), 1);
  const action = p.locator('.hour-review-list [data-act="approveLog"]').first(),
    id = await action.getAttribute("data-id");
  await action.click();
  assert.equal(await p.evaluate(id => state.hourLogs.find(l => l.id === asId(id)).status, id), "pending");
  await p.locator("#confirm-action").click();
  assert.equal(await p.evaluate(id => state.hourLogs.find(l => l.id === asId(id)).status, id), "approved");
  assert.equal(await p.locator(".hour-review-list").isVisible(), true);
  await p.evaluate(() => {
    state.hourLogs.push({
      id: 999,
      clubId: 2,
      userId: 2,
      name: currentUser().name,
      date: TODAY,
      hours: 2,
      place: "Library",
      activity: "Helping readers",
      supervisor: "Test person",
      contact: "test@example.org",
      status: "pending",
    });
    render();
  });
  assert.equal(await p.locator('.hour-review-list [data-act="approveLog"][data-id="999"]').count(), 0);
  await p.evaluate(() => reviewLog(999, "approved"));
  assert.equal(await p.evaluate(() => state.hourLogs.find(l => l.id === 999).status), "pending");
  await p.locator('.rail [data-v="clubs"]').click();
  await p.locator(".subtabs [data-v=club-hours-2]").click();
  const pending = p.getByRole("row", { name: /Helping readers/ });
  assert.match(await pending.textContent(), /Awaiting approval/);
  assert.equal(
    await p
      .getByRole("region", { name: /^Awaiting approval/ })
      .getByRole("row", { name: /Helping readers/ })
      .count(),
    1
  );
  assert.equal(
    await p
      .getByRole("region", { name: "Approved hours", exact: true })
      .getByRole("row", { name: /Helping readers/ })
      .count(),
    0
  );
  assert.equal(await pending.getByRole("link", { name: "test@example.org" }).count(), 1);
  await pending.getByRole("button", { name: /Withdraw/ }).click();
  await p.locator("#confirm-action").click();
  assert.equal(await pending.count(), 0);
  assert.equal(await p.getByRole("heading", { name: /^Awaiting approval/ }).count(), 0);
  assert.equal(await p.getByText("Behind", { exact: true }).count(), 0);
});

test("ordinary members cannot see club management controls", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => {
    state.session.userId = 3;
    ui.view = "clubs";
    ui.tour = null;
    render();
  });
  assert.equal(await p.locator('.club-tools,[data-act="newClubEvent"],[data-act="approveLog"]').count(), 0);
  assert.equal(await p.locator('.rail [data-v="manage"]').count(), 1);
  await p.locator('.rail [data-v="manage"]').click();
  assert.equal(await p.getByRole("button", { name: "Request organizer access" }).count(), 0);
});

test("Admin opens the current roster in a dialog and preserves the event list", async t => {
  const p = await helper.page(t);
  await helper.signIn(p, 1);
  await p.locator('.rail [data-v="manage"]').click();
  assert.equal(await p.locator(".club-code").count(), 2);
  await p.locator('.subtabs [data-v="members"]').click();
  const roles = await p.locator(".club-management table tbody tr > :nth-child(2)").allTextContents();
  const roleOrder = { Owner: 0, Officer: 1, Member: 2 };
  assert.deepEqual(roles.slice(0, 2), ["Owner", "Officer"]);
  assert.deepEqual(
    roles,
    [...roles].sort((a, b) => roleOrder[a] - roleOrder[b])
  );

  await p.locator('.subtabs [data-v="events"]').click();
  assert.equal(await p.getByRole("button", { name: "Calendar" }).count(), 0);
  const event = await p.evaluate(() => {
    const e = state.events.find(
      e => e.date === TODAY && activeRegs(e.id).some(r => r.status === "registered")
    );
    return { id: e.id, club: e.clubId || "", past: eventHasEnded(e) };
  });
  await p.locator(`[data-act="pickClub"][data-id="${event.club}"]`).click();
  if (event.past) await p.locator("[data-act=evtab][data-v=past]").click();
  await p.locator(`[data-act=goCheckin][data-id="${event.id}"]`).click();
  assert.equal(new URL(p.url()).hash, "#events");
  const modal = p.locator("#modal [role=dialog]");
  const entry = modal.locator("[data-act=removeRegistration]").first();
  const toRemove = await entry.getAttribute("data-id");
  await entry.click();
  const confirm = p.locator("#action-confirmation");
  assert.ok(
    (await confirm.textContent()).includes(
      await p.evaluate(id => rosterPerson(state.regs.find(r => r.id === asId(id))).name, toRemove)
    )
  );
  await confirm.getByRole("button", { name: "Cancel" }).click();
  assert.equal(await entry.evaluate(e => e === document.activeElement), true);
  await modal.locator('[data-act=mark][data-v="no-show"]').first().click();
  const getStatus = id => p.evaluate(id => state.regs.find(r => r.id === asId(id)).status, id);
  assert.equal(await getStatus(toRemove), "no-show");
  await modal.locator(`[data-act=mark][data-v=registered][data-id="${toRemove}"]`).click();
  assert.equal(await getStatus(toRemove), "registered");
  const present = p.locator('[data-act="mark"][data-v="attended"]').first(),
    regId = await present.getAttribute("data-id");
  await present.click();
  assert.equal(await getStatus(regId), "attended");
  await modal.locator(`[data-act=mark][data-v=registered][data-id="${regId}"]`).click();
  await entry.click();
  await confirm.getByRole("button", { name: "Remove", exact: true }).click();
  assert.equal(await getStatus(toRemove), "cancelled");
  assert.equal(await modal.isVisible(), true);
  await p.keyboard.press("Escape");
  assert.equal(await p.evaluate(() => document.activeElement.dataset.act), "goCheckin");
  await p.locator("[data-act=evtab][data-v=past]").click();
  assert.ok(await p.locator(".admin-events li").count());
  assert.equal(await p.locator("[data-act=editEvent]").count(), 0);
  await p.locator(".admin-events [data-act=moreInfo]").first().click();
  assert.equal(await modal.locator("[data-act=editEvent],[data-act=deleteEvent]").count(), 0);
});

test("retired organizer and organization routes lead to Admin and Profile", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.evaluate(() => {
    state.session.userId = state.users.find(u => u.role === "coordinator" && !u.verified).id;
    ui.view = "dashboard";
    ui.tour = null;
    render();
  });
  assert.equal(await p.locator('.rail [data-v="settings"]').count(), 0);
  await p.evaluate(() => handlers.nav("settings"));
  assert.equal(await p.locator("h1").textContent(), "Profile");
  assert.equal(await p.locator("#org-name,#org-zip").count(), 0);
  await p.evaluate(() => {
    state.session.userId = state.users.find(user => user.admin).id;
    handlers.nav("site-administration");
  });
  assert.equal(await p.locator("h1").textContent(), "Profile");
  assert.equal(await p.locator("#orgForm").count(), 0);
  await p.locator('.rail [data-v="manage"]').click();
  assert.equal(await p.locator('.subtabs [data-v="site-administration"]').count(), 0);
  assert.equal(await p.locator('.subtabs [data-v="organizers"]').count(), 0);
  await p.evaluate(() => {
    location.hash = "organizers";
  });
  await p.waitForURL("**/#manage");
  assert.equal(await p.getByRole("heading", { name: "Clubs You Manage", exact: true }).count(), 1);
  assert.equal(await p.locator('.subtabs [data-v="events"]').count(), 1);
});

test("Inbox combines shift updates with announcements and expands messages without cards", async t => {
  const p = await helper.page(t, { viewport: { width: 390, height: 844 } });
  await helper.signIn(p);
  await p.getByRole("button", { name: "More", exact: true }).click();
  await p.locator('.rail [data-v="news"]').click();
  assert.ok(
    await p.locator(".rail").evaluate(nav => {
      const r = nav.getBoundingClientRect();
      const end = Math.max(...[...nav.children].map(e => e.getBoundingClientRect().bottom));
      return r.bottom - end <= 16;
    }),
    "Mobile navigation fits its visible rows without an empty stretched area"
  );
  const initialMessages = await p.locator(".message").count();
  await p.evaluate(() => {
    state.notices.push({
      id: 999,
      userId: 2,
      text: "Your shift was updated.",
      at: new Date().toISOString(),
      read: false,
    });
    handlers.nav("news");
  });
  assert.equal(await p.locator(".message").count(), initialMessages + 1);
  assert.equal(await p.locator(".message.card").count(), 0);
  assert.match(await p.locator(".message-note").first().textContent(), /Your shift was updated/);
  const message = p.locator("details.message").first();
  await message.locator("summary").focus();
  await p.keyboard.press("Enter");
  assert.equal(await message.evaluate(el => el.open), true);
  await p.evaluate(() => render());
  assert.equal(await message.evaluate(el => el.open), true);
});

test("coordinator composition sends an update to one event and preserves delete confirmation", async t => {
  const p = await helper.page(t);
  await helper.signIn(p, 1);
  await p.locator('.rail [data-v="news"]').click();
  await p.locator('.subtabs [data-v="updates"]').click();
  const before = await p.evaluate(() => state.announcements.length);
  const compose = p.getByRole("button", { name: "Send event update" }),
    dialog = p.getByRole("dialog", { name: "Send event update" });
  await compose.focus();
  await p.keyboard.press("Enter");
  await dialog.waitFor();
  assert.equal(await p.evaluate(() => document.querySelector("#app").inert), true);
  await p.keyboard.press("Escape");
  assert.equal(await dialog.count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement.id), "inbox-compose");
  await compose.click();
  await dialog.getByRole("button", { name: "Review update" }).click();
  assert.equal(await p.locator("#an-title").getAttribute("aria-invalid"), "true");
  const event = await p.evaluate(() => {
    const e = eventUpdateOptions()[0];
    if (!activeRegs(e.id).length)
      DB.add("regs", { id: DB.newId("regs"), userId: 2, eventId: e.id, status: "registered", hours: 0 });
    return String(e.id);
  });
  await p.locator("#an-aud").selectOption(event);
  await p.locator("#an-title").fill("Library service update");
  await p.locator("#an-body").fill("Please arrive at the side entrance.\nBring a water bottle.");
  await p.mouse.click(5, 5);
  assert.equal(await dialog.isVisible(), true);
  await p.evaluate(() => render());
  assert.equal(await p.locator("#an-title").inputValue(), "Library service update");
  await dialog.getByRole("button", { name: "Review update" }).click();
  await p
    .getByRole("dialog", { name: "Send this event update?" })
    .getByRole("button", { name: "Send event update", exact: true })
    .click();
  assert.equal(await dialog.count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement.id), "inbox-compose");
  assert.equal(await p.evaluate(() => state.announcements.length), before + 1);
  const id = await p.evaluate(() => state.announcements[state.announcements.length - 1].id),
    message = p.locator(`#message-announcement-${id}`);
  await message.locator("summary").click();
  await message.locator('[data-act="arm"]').click();
  assert.equal(await message.evaluate(el => el.open), true);
  await message.locator('[data-act="confirm"]').click();
  assert.equal(await p.evaluate(() => state.announcements.length), before);
});

test("all role screens and expanded content fit phone, tablet, desktop, and large text", async t => {
  const p = await helper.page(t);
  for (const [width, height, font, theme, hc] of [
    [1440, 1000, 15, "light", false],
    [1024, 768, 15, "light", false],
    [768, 1024, 15, "light", false],
    [390, 844, 15, "dark", false],
    [320, 740, 21, "light", true],
  ]) {
    await p.setViewportSize({ width, height });
    for (const id of [2, 1, 15]) {
      const views = await p.evaluate(
        ({ id, font, theme, hc }) => {
          state.session.userId = id;
          ui.view = "dashboard";
          ui.tour = null;
          state.prefs = { font, theme, hc };
          render();
          return Object.keys(VIEWS).filter(
            view => sectionOf(currentUser(), view) || ["profile", "help"].includes(view)
          );
        },
        { id, font, theme, hc }
      );
      for (const view of views) {
        await p.evaluate(view => {
          handlers.nav(view);
          document.querySelectorAll("details.disclosure").forEach(el => (el.open = true));
        }, view);
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          `${width}px, user ${id}, ${view}`
        );
      }
    }
  }
});

test("tutorial follows the revised routes and keyboard focus without marking Inbox read", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  const before = await p.evaluate(() => unreadCount(currentUser()));
  await p.evaluate(() => startTour());
  let visits = 0;
  while (await p.locator(".tour").count()) {
    assert.equal(await p.evaluate(() => document.activeElement.id), "tour-title");
    await p.locator("#tour-next").click();
    assert.ok(++visits < 12);
  }
  assert.equal(await p.evaluate(() => unreadCount(currentUser())), before);
  await p.locator('.pv-tools [data-v="help"]').click();
  await p.getByRole("button", { name: "Take the tour", exact: true }).click();
  assert.equal(await p.locator(".tour-feature").count(), 1);
  assert.equal(
    await p
      .locator("#tour-card")
      .evaluate(el => el.previousElementSibling.classList.contains("tour-feature")),
    true
  );
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".tour").count(), 0);
});

test(
  "axe finds no accessibility violations across role screens and account forms",
  { skip: !axePath },
  async t => {
    const p = await helper.page(t);
    await helper.loadAxe(p, axePath);
    const scan = async label =>
      assert.deepEqual(
        await p.evaluate(async () =>
          (await window.axe.run()).violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) }))
        ),
        [],
        label
      );
    for (const [width, theme] of [
      [1440, "light"],
      [390, "light"],
      [1440, "dark"],
      [390, "dark"],
    ]) {
      await p.setViewportSize({ width, height: 1000 });
      await p.evaluate(theme => {
        state.prefs.theme = theme;
        applyPrefs();
      }, theme);
      for (const id of [null, 2, 1]) {
        const views = await p.evaluate(id => {
          state.session.userId = id;
          ui.view = "dashboard";
          ui.tour = null;
          render();
          return id
            ? Object.keys(VIEWS).filter(
                view => sectionOf(currentUser(), view) || ["profile", "help"].includes(view)
              )
            : ["login", "signup"];
        }, id);
        for (const view of views) {
          await p.evaluate(
            ({ view, id }) => {
              if (id) handlers.nav(view);
              else {
                ui.authMode = view === "signup" ? "signup" : "login";
                render();
              }
            },
            { view, id }
          );
          await scan(`${width}px ${theme} user ${id}: ${view}`);
          if (id === 1 && view === "updates") {
            await p.locator("#inbox-compose").click();
            await scan(`${width}px ${theme} announcement composer`);
            await p.keyboard.press("Escape");
          }
        }
      }
    }
  }
);

test("a new member can join, log outside service, and receive approved hours through the merged club workflow", async t => {
  const p = await helper.page(t);
  await p.locator('.landing-actions a[href="#signup"]').click();
  await p.locator("#su-name").fill("Jamie Volunteer");
  await p.locator("#su-email").fill("jamie@example.org");
  await p.locator("#su-pass").fill("Demo1234");
  await p.locator("#su-pass2").fill("Demo1234");
  assert.equal(await p.locator("#su-waiver").count(), 0);
  await p.locator("#su-age").check();
  await p.locator('#signupForm [type="submit"]').click();
  await p.locator('[data-act="tourEnd"]').click();
  const userId = await p.evaluate(() => currentUser().id);
  await p.evaluate(() => handlers.nav("hours"));
  assert.equal(await p.locator(".hours-total strong").textContent(), "0");
  assert.equal(await p.getByRole("button", { name: "Download CSV" }).count(), 0);
  await p.getByText(/Hours appear after an organizer records your attendance/).waitFor();
  await p.locator('.rail [data-v="manage"]').click();
  await p.getByRole("heading", { name: "You don’t manage any clubs yet" }).waitFor();
  const createClub = p.getByRole("button", { name: "Create a Club", exact: true });
  assert.equal(await createClub.count(), 1);
  assert.equal(await createClub.getAttribute("aria-haspopup"), "dialog");
  await createClub.click();
  const setup = p.getByRole("dialog", { name: "Create a club" });
  assert.equal(await setup.isVisible(), true);
  assert.equal(await p.locator("#app").evaluate(el => el.inert), true);
  await setup.getByRole("button", { name: "Enter club details" }).click();
  await setup.getByLabel("Club name").fill("Library helpers");
  await setup.getByRole("button", { name: "Back" }).click();
  await setup.getByRole("button", { name: "Enter club details" }).click();
  assert.equal(await setup.getByLabel("Club name").inputValue(), "Library helpers");
  await setup.getByRole("button", { name: "Review club" }).click();
  assert.equal(await p.evaluate(() => document.activeElement.id), "cl-contact");
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Keep editing" }).click();
  assert.equal(await setup.getByLabel("Club name").inputValue(), "Library helpers");
  await setup.getByRole("button", { name: "Cancel" }).click();
  await p.getByRole("button", { name: "Discard details" }).click();
  assert.equal(await p.evaluate(() => ui.clubDraft), null);
  assert.equal(await createClub.evaluate(el => el === document.activeElement), true);
  await p.locator('.rail [data-v="clubs"]').click();
  await p.locator("#jc-code").fill("HOSA-7K2PQM");
  await p.locator('#joinForm [type="submit"]').click();
  assert.equal(await p.locator(".club-entry").count(), 1);
  await p.getByRole("link", { name: "View service record" }).click();
  await p.locator('[data-act="logHours"]').click();
  await p.locator("#lg-hours").fill("2.5");
  await p.locator("#lg-place").fill("Community library");
  await p.locator("#lg-activity").fill("Helped children select books and practice reading.");
  await p.locator("#lg-sup").fill("Morgan Reader");
  await p.locator("#lg-contact").fill("morgan@example.org");
  await p.locator('#logForm [type="submit"]').click();
  const logId = await p.evaluate(() => state.hourLogs[state.hourLogs.length - 1].id);
  assert.equal(await p.evaluate(id => state.hourLogs.find(l => l.id === id).status, logId), "pending");
  await p.evaluate(() => handlers.logout());
  await helper.signIn(p, 1);
  await p.locator('.rail [data-v="clubs"]').click();
  await p.locator('.rail [data-v="manage"]').click();
  await p.locator('.subtabs [data-v="review-hours"]').click();
  await p.locator('[data-act="approveLog"][data-id="' + logId + '"]').click();
  await p.locator("#confirm-action").click();
  assert.equal(await p.evaluate(id => clubHours(1, id).approved, userId), 2.5);
  await p.evaluate(() => handlers.logout());
  await p.locator("#li-email").fill("jamie@example.org");
  await p.locator("#li-pass").fill("Demo1234");
  await p.locator('#loginForm [type="submit"]').click();
  await p.locator('.rail [data-v="shifts"]').click();
  await p.locator('.subtabs [data-v="hours"]').click();
  assert.equal(await p.locator(".hours-total strong").textContent(), "2.5");
  await p.locator('.rail [data-v="clubs"]').click();
  assert.match(await p.locator(".club-entry").textContent(), /2.5 of 10 hours/);
});

test("club event creation retains protected membership and modal keyboard focus", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.locator('.rail [data-v="clubs"]').click();
  await p.locator('.rail [data-v="manage"]').click();
  await p.locator("[data-act=clubEvents]").click();
  await p.locator('[data-act="newClubEvent"]').click();
  assert.equal(await p.locator("#app").evaluate(el => el.inert), true);
  assert.equal(await p.evaluate(() => document.activeElement.id), "modal-title");
  await p.locator("#ef-title").focus();
  await p.keyboard.press("Shift+Tab");
  assert.equal(await p.evaluate(() => document.activeElement.textContent), "Continue to location");
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => document.activeElement.id), "ef-title");
  await p.locator("#ef-title").fill("Community reading afternoon");
  await p.locator("#ef-desc").fill("Help children select books and practice reading.");
  await p.getByRole("button", { name: "Continue to location" }).click();
  await p.locator("#ef-loc").fill("1420 Mill");
  const suggestion = p.getByRole("button", { name: /1420 Mill Street.*20001/ });
  await suggestion.waitFor();
  await p.locator("#ef-loc").press("ArrowDown");
  assert.equal(await suggestion.evaluate(el => el === document.activeElement), true);
  await p.keyboard.press("Enter");
  assert.equal(await p.locator("#ef-zip").inputValue(), "20001");
  await p.getByRole("button", { name: "Review event" }).click();
  assert.match(await p.locator("#event-draft-summary").textContent(), /Members and invited guests/);
  await p.getByRole("button", { name: "Publish event" }).click();
  assert.equal(await p.locator("#eventForm").count(), 0);
  assert.equal(await p.evaluate(() => state.events[state.events.length - 1].clubId), 2);
  assert.equal(await p.evaluate(() => document.activeElement.dataset.act), "newClubEvent");
  assert.equal(await p.locator(".event-toolbar").isVisible(), true);
});

test("calendar controls keep dates, times, status names, and usable phone targets", async t => {
  const p = await helper.page(t);
  await helper.signIn(p);
  await p.locator('.rail [data-v="shifts"]').click();
  await p.getByRole("button", { name: "Calendar", exact: true }).click();
  for (const width of [1440, 768, 320]) {
    await p.setViewportSize({ width, height: 900 });
    const chip = p.locator(".cal-chip:visible").first();
    assert.ok(await chip.count());
    assert.match(await chip.getAttribute("aria-label"), /AM|PM/);
    assert.match(await chip.getAttribute("aria-label"), /Signed up/);
    if (width === 320) assert.ok((await chip.evaluate(el => el.getBoundingClientRect().height)) >= 44);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
});

test("coordinator creates a custom-location event with the essentials and finds its roster on a phone", async t => {
  const p = await helper.page(t, { viewport: { width: 390, height: 844 } });
  await helper.signIn(p, 1);
  await p.getByRole("button", { name: "More", exact: true }).click();
  await p.locator('.rail [data-v="manage"]').click();
  await p.locator('.subtabs [data-v="events"]').click();
  assert.equal(await p.locator("#admin-event-filter-toggle").count(), 0);
  assert.equal(await p.getByLabel("Search events", { exact: true }).isVisible(), true);
  await p.locator('[data-act="pickClub"][data-id=""]').click();
  await p.getByRole("button", { name: "New event", exact: true }).click();
  assert.equal(await p.locator("#ef-cat").isVisible(), false);
  await p.locator("#ef-title").fill("River cleanup");
  await p.getByRole("button", { name: "Continue to location" }).click();
  assert.equal(await p.locator("#ef-desc").getAttribute("aria-invalid"), "true");
  await p.locator("#ef-desc").fill("Pick up litter along the river path.");
  await p.locator("#ef-slots").fill("12");
  await p.getByRole("button", { name: "Continue to location" }).click();
  await p.locator("#ef-loc").fill("West footbridge");
  await p.getByRole("button", { name: "Review event" }).click();
  assert.equal(await p.locator("#ef-loc").getAttribute("aria-invalid"), "true");
  await p.locator("#ef-loc").fill("1200 Main Street");
  await p.locator("#ef-city").fill("Boston");
  await p.locator("#ef-state").selectOption("MA");
  await p.locator("#ef-zip").fill("02108");
  await p.getByRole("button", { name: "Review event" }).click();
  assert.match(await p.locator("#event-draft-summary").textContent(), /1200 Main Street, Boston, MA 02108/);
  await p.getByRole("button", { name: "Back", exact: true }).click();
  assert.equal(await p.locator("#ef-zip").inputValue(), "02108");
  await p.getByRole("button", { name: "Review event" }).click();
  await p.getByRole("button", { name: "Publish event" }).click();
  assert.equal(await p.locator("#eventForm").count(), 0);
  const e = await p.evaluate(() => state.events.find(e => e.title === "River cleanup"));
  assert.deepEqual([e.category, e.zip, e.slots, e.clubId], ["Other", "02108", 12, null]);
  assert.deepEqual(e.address, { street: "1200 Main Street", city: "Boston", state: "MA", zip: "02108" });
  const roster = p.getByRole("button", { name: "Roster for River cleanup", exact: true });
  assert.equal(await roster.isVisible(), true);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await roster.click();
  assert.equal(await p.evaluate(() => ui.ciEvent), e.id);
});

test("coordinator deletion waits for explicit confirmation and preserves the event details on escape", async t => {
  const p = await helper.page(t);
  await helper.signIn(p, 1);
  await p.locator('.rail [data-v="manage"]').click();
  await p.locator('.subtabs [data-v="events"]').click();
  await p.locator('[data-act="pickClub"][data-id=""]').click();
  const event = p.locator('.shift-row [data-act="moreInfo"]').first();
  const id = await event.getAttribute("data-id");
  await event.click();
  await p.locator("#modal summary").click();
  const del = p.locator('#modal [data-act="deleteEvent"]');
  await del.click();
  const prompt = p.getByRole("dialog", { name: "Delete this event?" });
  assert.equal(await prompt.evaluate(el => el.classList.contains("confirm-compact")), true);
  await p.keyboard.press("Escape");
  assert.equal(await del.isVisible(), true);
  assert.equal(await del.evaluate(el => el === document.activeElement), true);
  assert.equal(await p.evaluate(id => !!eventById(asId(id)), id), true);
  await del.click();
  await prompt.getByRole("button", { name: "Delete event", exact: true }).click();
  assert.equal(await prompt.isVisible(), false);
  assert.equal(await p.locator('#modal [role="dialog"]').count(), 0);
  assert.equal(await p.evaluate(id => !!eventById(asId(id)), id), false);
});

test("a club announcement reaches its members and ordinary volunteers have only an Inbox", async t => {
  const p = await helper.page(t, { viewport: { width: 390, height: 844 }, hasTouch: true });
  await helper.signIn(p, 2);
  await p.getByRole("button", { name: "More", exact: true }).tap();
  await p.locator(".rail [data-v=news]").tap();
  await p.locator(".subtabs [data-v=updates]").tap();
  const send = p.locator("[data-act=clubBroadcast]").first();
  const clubId = await p.evaluate(() => announcementClubs(currentUser())[0].id);
  await send.tap();
  if (await p.locator("#broadcast-club").count())
    await p.locator("#broadcast-club").selectOption(String(clubId));
  await p.locator("#broadcast-body").fill("Meet outside the gym at noon.");
  await p.locator("#clubBroadcastForm [type=submit]").tap();
  await p.locator("#confirm-action").tap();
  await p.getByText("Club announcement posted.", { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => ui.view), "updates");
  await p.evaluate(id => {
    state.session.userId = clubMembers(id).find(m => m.role === "member").userId;
    ui.view = "dashboard";
    render();
    handlers.nav("news");
  }, clubId);
  assert.equal(await p.locator(".subtabs [data-v=updates],[data-act=clubBroadcast]").count(), 0);
  await p.locator("[id^=message-club-] summary").first().tap();
  assert.equal(
    await p.locator(".message-body").filter({ hasText: "Meet outside the gym at noon." }).isVisible(),
    true
  );
  await p.evaluate(() => handlers.nav("updates"));
  assert.equal(await p.locator("#clubBroadcastForm,[data-act=clubBroadcast],#inbox-compose").count(), 0);
});

test("SchooLinks PDF previews mixed statuses and routes each entry", async t => {
  const p = await helper.page(t, { viewport: { width: 390, height: 844 } });
  await helper.signIn(p);
  await p.evaluate(() => handlers.nav("club-hours-1"));
  const date = await p.evaluate(() => TODAY);
  const fixture = require("./schoolinks-fixture.cjs")(date);
  await p.getByRole("button", { name: "Import SchooLinks hours" }).click();
  let readerRequests = 0;
  const reader = /\/js\/pdfjs\/pdf\.min\.mjs(?:\?.*)?$/;
  await p.route(reader, async route => {
    readerRequests++;
    if (new URL(route.request().url()).searchParams.has("retry")) return route.continue();
    await route.fulfill({ status: 503, body: "DEPLOYMENT_PAUSED" });
  });
  await p
    .locator("#schoolinks-file")
    .setInputFiles({ name: "screenshot.png", mimeType: "image/png", buffer: Buffer.from("image data") });
  await p.getByRole("button", { name: "Review report" }).click();
  await p.getByText(/instead of taking a screenshot/).waitFor();
  assert.equal(readerRequests, 0);
  await p
    .locator("#schoolinks-file")
    .setInputFiles({ name: "schoolinks.pdf", mimeType: "application/pdf", buffer: fixture });
  await p.getByRole("button", { name: "Review report" }).click();
  await p.getByText(/The site is temporarily unavailable/).waitFor();
  await p.getByRole("button", { name: "Review report" }).click();
  await p.getByRole("dialog", { name: "Review service entries" }).waitFor();
  await p.getByRole("button", { name: "Cancel", exact: true }).click();
  await p.unroute(reader);
  const preview = async () => {
    await p.getByRole("button", { name: "Import SchooLinks hours" }).click();
    await p.getByRole("heading", { name: "Download your Detailed Report" }).waitFor();
    await p
      .locator("#schoolinks-file")
      .setInputFiles({ name: "schoolinks.pdf", mimeType: "application/pdf", buffer: fixture });
    await p.getByRole("button", { name: "Review report" }).click();
    await p.getByRole("dialog", { name: "Review service entries" }).waitFor({ timeout: 10000 });
  };
  await preview();
  assert.equal(await p.getByRole("checkbox", { name: /Auto-confirm/ }).count(), 1);
  assert.equal(await p.getByRole("checkbox", { name: /Send for officer review/ }).count(), 1);
  assert.match(await p.locator("#schoolinksReviewForm").textContent(), /1 entry was skipped/);
  assert.equal(await p.evaluate(() => state.hourLogs.some(row => row.source === "schoolinks")), false);
  await p.getByRole("button", { name: "Import selected hours" }).click();
  assert.match(
    await p.getByRole("row", { name: /Sort new books/ }).textContent(),
    /Confirmed from SchooLinks/
  );
  assert.match(await p.getByRole("row", { name: /Help with returns/ }).textContent(), /Awaiting approval/);
  assert.equal(await p.getByText("Discarded entry").count(), 0);
  await preview();
  await p.getByRole("button", { name: "Import selected hours" }).click();
  await p.getByText(/2 already recorded/).waitFor();
  assert.equal(await p.evaluate(() => state.hourLogs.filter(row => row.source === "schoolinks").length), 2);
  await p.evaluate(() => {
    state.session.userId = 1;
    ui.club = 1;
    handlers.nav("review-hours");
  });
  await p.getByText("Help with returns", { exact: true }).waitFor();
  assert.equal(await p.getByText("Sort new books", { exact: true }).count(), 0);
  await p.getByRole("button", { name: "Approve all for Maya Chen" }).click();
  await p.locator("#confirm-action").click();
  assert.equal(
    await p.evaluate(() => state.hourLogs.find(row => row.activity === "Help with returns").status),
    "approved"
  );
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test("Profile saves a contact address, changes a password, and requires two deletion screens", async t => {
  const p = await helper.page(t);
  await helper.signIn(p, 3);
  await p.locator('a[data-v="profile"]:visible').click();
  assert.equal(await p.locator('#p-emergency,[data-act="requestOrganizer"]').count(), 0);
  for (const label of ["ZIP code", "Contact email", "Phone number"]) {
    assert.equal(await p.getByLabel(label, { exact: true }).getAttribute("required"), null);
  }
  await p.locator("#p-name").fill("Fixture name");
  await p.locator("#p-email").fill("contact@example.org");
  await p.locator("#p-phone").fill("555-0100-123");
  await p.locator("#p-location").fill("02108");
  await p.locator("#p-hour-goal").fill("42");
  await p.getByRole("button", { name: "Save profile" }).click();
  const u = await p.evaluate(() => currentUser());
  assert.equal(u.contactEmail, "contact@example.org");
  assert.equal(u.zip, "02108");
  assert.notEqual(u.email, u.contactEmail);
  assert.equal(u.hourGoal, 42);
  for (const page of ["dashboard", "hours"]) {
    await p.evaluate(view => handlers.nav(view), page);
    assert.equal(
      await p.getByRole("progressbar", { name: "Personal service hour goal" }).getAttribute("aria-valuetext"),
      await p.evaluate(() => `${fmtH(userStats(currentUser().id).hours)} of 42 hours`)
    );
  }
  await p.getByRole("link", { name: "Edit personal goal" }).click();
  assert.equal(await p.locator("#p-hour-goal").inputValue(), "42");
  await p.getByRole("button", { name: "Change password" }).click();
  await p.locator("#current-password").fill("demo1234");
  await p.locator("#new-password").fill("SampleNew123");
  await p.locator("#confirm-password").fill("SampleNew123");
  await p.getByRole("button", { name: "Save password" }).click();
  assert.equal(await p.evaluate(() => checkPassword("SampleNew123", currentUser())), true);
  await p.getByRole("button", { name: "Delete account", exact: true }).click();
  const first = p.getByRole("dialog", { name: "Review account deletion" });
  await first.getByText(/retain past attendance/).waitFor();
  assert.equal(await first.getByRole("button", { name: /permanently/i }).count(), 0);
  await first.getByRole("button", { name: "Continue to deletion" }).click();
  const last = p.getByRole("dialog", { name: "Permanently delete your account?" });
  await last.getByLabel("Password").fill("SampleNew123");
  await last.getByRole("button", { name: "Delete my account permanently" }).click();
  await p.waitForFunction(() => !currentUser());
});

test("Club opportunities omit proximity filters and show a readable calendar", async t => {
  const p = await helper.page(t, { viewport: { width: 390, height: 844 } });
  await helper.signIn(p);
  await p.locator('.rail [data-v="find"]').click();
  await p.getByRole("heading", { name: "Opportunities", exact: true }).waitFor();
  await p.evaluate(() => {
    const club = clubsOf(currentUser().id)[0];
    state.events.push({
      ...state.events[0],
      id: 99100,
      title: "Distant club event",
      date: addDays(7),
      clubId: club.id,
      zip: "02108",
      slots: 20,
      registeredCount: 0,
      location: "Distant location",
    });
    handlers.nav("club-opportunities");
  });
  await p.getByRole("heading", { name: "Club events", exact: true }).waitFor();
  assert.equal(await p.locator("#nearby-filters,#f-location,#f-nearby,#f-cat").count(), 0);
  await p.getByRole("button", { name: "Calendar", exact: true }).click();
  await p
    .locator(".calendar-agenda")
    .getByRole("button", { name: /Distant club event/ })
    .waitFor();
  assert.equal(await p.locator(".cal-grid").isVisible(), false);
  await p.getByRole("button", { name: "List", exact: true }).click();
  await p.locator("#open-shifts").getByText("Distant club event", { exact: true }).waitFor();
});
