const test = require("node:test");
const assert = require("node:assert/strict");
const helper = require("./browser-helpers.cjs");
const { installGuestFirebase } = require("./firebase-standin.cjs");
test.before(helper.start);
test.after(helper.stop);

// The hosted site: Firebase configured, nobody signed in.
async function hostedPage(t, hash = "") {
  const p = await helper.page(t);
  await p.addInitScript(installGuestFirebase);
  await p.route("**/js/firebase-config.js", r =>
    r.fulfill({
      contentType: "text/javascript",
      body: 'window.FIREBASE_CONFIG={apiKey:"fixture"}; window.FIREBASE_SDK_BASE="/firebase-fixture/";',
    })
  );
  await p.route("**/firebase-fixture/**", r => r.fulfill({ contentType: "text/javascript", body: "" }));
  await p.goto(new URL(p.url()).origin + "/index.html" + hash);
  await p.waitForFunction(() => window.guestMock.ready());
  await p.evaluate(() => window.guestMock.auth.notify(null));
  return p;
}

test("one signup demo supports both workflows, isolates data, and returns to signup", async t => {
  const p = await hostedPage(t);
  await p.locator('.landing-actions a[href="#signup"]').click();
  await p.getByRole("link", { name: "Open demo", exact: true }).click();
  await p.waitForSelector(".pv-sidebar");
  assert.equal(await p.evaluate(() => ui.demo && !DB.live), true);
  assert.match(await p.locator(".pv-brand").textContent(), /Demo with sample data/);
  assert.match(await p.locator(".pv-footer").textContent(), /Fictional sample records/);
  assert.equal(await p.locator("h1").textContent(), "Welcome back, Maya");
  const identity = await p.evaluate(() => currentUser().id);
  await p.goBack();
  await p.getByRole("link", { name: "Open demo", exact: true }).waitFor();
  await p.goForward();
  await p.getByRole("heading", { name: "Welcome back, Maya", exact: true }).waitFor();
  assert.equal(await p.evaluate(() => currentUser().id), identity);
  await p.locator('.rail a[data-v="find"]').click();
  const signUp = p.locator('#open-shifts [data-act="signup"]').first();
  const minAge = await signUp.evaluate(button => eventById(asId(button.dataset.id)).minAge);
  assert.ok(minAge, "The sample shift sets a minimum age");
  await signUp.click();
  const dialog = p.getByRole("dialog", { name: "Sign up for this shift?" });
  assert.match(await dialog.textContent(), new RegExp(`Ages ${minAge} and older`));
  await dialog.getByRole("textbox", { name: /Comments/ }).fill("Sample sign-up");
  await dialog.getByRole("button", { name: "Confirm sign-up" }).click();
  assert.equal(
    await p.evaluate(() =>
      state.regs.some(r => r.userId === currentUser().id && r.comments === "Sample sign-up")
    ),
    true
  );
  await p.locator('.rail a[data-v="manage"]').click();
  await p.locator('[data-act="manageClub"]').first().click();
  assert.ok(await p.locator('[data-act="clubCsvDownload"]').isVisible());
  assert.equal(await p.evaluate(() => currentUser().id), identity);
  assert.deepEqual(await p.evaluate(() => window.guestMock.writes), []);
  await p.evaluate(() => window.guestMock.auth.notify(null));
  assert.equal(await p.evaluate(() => currentUser().id), identity);
  await p.locator('.pv-utility-links [data-act="logout"]').click();
  await p.waitForFunction(() => !currentUser() && !ui.demo);
  assert.equal(new URL(p.url()).hash, "#signup");
  assert.equal(await p.getByRole("link", { name: "Open demo", exact: true }).count(), 1);
});

test("legacy demo links use the same sample account", async t => {
  const p = await hostedPage(t, "#demo-volunteer");
  const coordinator = await hostedPage(t, "#demo-coordinator");
  for (const page of [p, coordinator]) {
    assert.equal(await page.locator("h1").textContent(), "Welcome back, Maya");
    assert.equal(await page.evaluate(() => currentUser().id), 2);
  }
});

test("demo changes stay in this browser until the sample data is reset", async t => {
  const p = await hostedPage(t, "#demo-volunteer");
  await p.waitForSelector(".pv-sidebar");
  const before = await p.evaluate(() => state.regs.length);
  await p.evaluate(() => {
    const e = state.events.find(x => x.date > TODAY && !x.clubId && spotsLeft(x) > 0);
    DB.add("regs", {
      id: DB.newId("regs"),
      userId: currentUser().id,
      eventId: e.id,
      status: "registered",
      hours: 0,
    });
    save();
  });
  await p.reload();
  await p.waitForFunction(() => window.guestMock.ready());
  await p.evaluate(() => window.guestMock.auth.notify(null));
  await p.waitForSelector(".pv-sidebar"); // a refresh stays in the demo
  assert.equal(await p.evaluate(() => state.regs.length), before + 1);
  await p.locator('[data-act="arm"][data-v="resetdemo:sample"]').click();
  await p.locator('[data-act="confirm"]').click();
  assert.equal(await p.evaluate(() => state.regs.length), before);
  assert.deepEqual(await p.evaluate(() => window.guestMock.writes), []);
});

test("hosted demo resolves one event address, ignores stale searches and keeps ambiguous streets selectable", async t => {
  const p = await hostedPage(t, "#demo");
  await p.locator(".pv-sidebar").waitFor();
  await p.evaluate(() => {
    window.FIREBASE_APP_CHECK_SITE_KEY = "fixture";
    window.searchRequests = [];
    Cloud.workspace = (action, data, options) =>
      new Promise(resolve => searchRequests.push({ action, data, options, resolve }));
    handlers.nav("events");
  });
  await p.locator("[data-act=newEvent]").click();
  await p.fill("#ef-title", "School supplies drive");
  await p.fill("#ef-desc", "Collect supplies at the school entrance.");
  await p.getByRole("button", { name: "Continue to location" }).click();
  await p.fill("#ef-loc", "1000 Oak Street");
  await p.waitForFunction(() => searchRequests.length === 1);
  await p.fill("#ef-loc", "20700 Kingsland Blvd");
  await p.waitForFunction(() => searchRequests.length === 2);
  const result = {
    address: { street: "20700 Kingsland Boulevard", city: "Katy", state: "TX", zip: "77450" },
    point: { lat: 29.7, lon: -95.7 },
  };
  await p.evaluate(result => {
    searchRequests[1].resolve({ items: [result] });
    searchRequests[0].resolve({ items: [] });
  }, result);
  assert.deepEqual(await p.evaluate(() => searchRequests.map(r => [r.action, r.options.publicAccess])), [
    ["demoAddress", true],
    ["demoAddress", true],
  ]);
  assert.equal(await p.inputValue("#ef-city"), "Katy");
  assert.equal(await p.inputValue("#ef-state"), "TX");
  assert.equal(await p.inputValue("#ef-zip"), "77450");
  await p.fill("#ef-loc", "20900 Kingsland Blvd");
  assert.equal(await p.inputValue("#ef-zip"), "");
  await p.waitForFunction(() => searchRequests.length === 3);
  await p.evaluate(result => {
    const address = { ...result.address, street: "20900 Kingsland Boulevard" };
    searchRequests[2].resolve({
      items: [{ address }, { address: { ...address, city: "Houston", zip: "77003" } }],
    });
  }, result);
  await p.locator(".address-suggestion").first().waitFor();
  assert.equal(await p.inputValue("#ef-city"), "");
  await p.locator("#ef-loc").press("ArrowDown");
  await p.keyboard.press("ArrowDown");
  const second = p.locator(".address-suggestion").nth(1);
  assert.equal(await second.evaluate(el => el === document.activeElement), true);
  const choice = await second.locator("span").textContent();
  await p.keyboard.press("Enter");
  assert.equal(await p.inputValue("#ef-city"), choice.split(",")[0]);
  await p.fill("#ef-loc", "20700 Kingsland Blvd");
  await p.getByRole("button", { name: "Review event" }).click();
  await p.getByText("20700 Kingsland Boulevard, Katy, TX 77450", { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => searchRequests.length), 3);
  await p.getByRole("button", { name: "Publish event" }).click();
  const e = await p.evaluate(() => state.events.find(e => e.title === "School supplies drive"));
  assert.deepEqual(e.addressPoint, result.point);
  assert.deepEqual(e.address, result.address);
  assert.equal(e.addressProof, undefined);
});

test("failed lookup supports retry, pasted addresses and editing a new street after entering locality", async t => {
  const p = await hostedPage(t, "#demo");
  await p.locator(".pv-sidebar").waitFor();
  await p.setViewportSize({ width: 320, height: 640 });
  await p.evaluate(() => {
    window.FIREBASE_APP_CHECK_SITE_KEY = "fixture";
    window.lookupCount = 0;
    Cloud.workspace = async () => {
      lookupCount++;
      throw new Error("No connection");
    };
    handlers.nav("events");
  });
  await p.locator("[data-act=newEvent]").click();
  await p.fill("#ef-title", "Reading club");
  await p.fill("#ef-desc", "Read aloud with elementary school students.");
  await p.getByRole("button", { name: "Continue to location" }).click();
  await p.fill("#ef-loc", "110 Main St, Boston, MA 02108");
  await p.getByRole("button", { name: "Review event" }).click();
  await p.getByText("110 Main St, Boston, MA 02108", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Back", exact: true }).click();
  await p.fill("#ef-loc", "");
  assert.equal(await p.locator("#ef-manual").count(), 0);
  await p.fill("#ef-loc", "88888 Unmapped Way");
  await p.locator("#ef-retry").click();
  await p.waitForFunction(() => lookupCount === 3);
  await p.locator("#ef-retry").waitFor();
  await p.fill("#ef-loc", "110 Main St");
  await p.fill("#ef-zip", "02108");
  assert.equal(await p.inputValue("#ef-state"), "MA");
  await p.getByRole("button", { name: "Review event" }).click();
  await p.getByText("110 Main St, Boston, MA 02108", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Back", exact: true }).click();
  await p.fill("#ef-venue", "Cinco Ranch Community Center");
  for (const street of ["24033 Cinco Ranch Boulevard", "24033 Cinco Ranch Blvd."]) {
    await p.fill("#ef-loc", street);
    await p.waitForFunction(() => document.getElementById("ef-zip").value === "77494");
    assert.equal(await p.inputValue("#ef-state"), "TX");
    assert.equal(await p.inputValue("#ef-city"), "Katy");
    assert.match(await p.locator("#ef-address-status").textContent(), /range/);
  }
  assert.equal(await p.evaluate(() => lookupCount), 6);
  await p.getByRole("button", { name: "Review event" }).click();
  await p.locator(".event-review-venue").getByText("Cinco Ranch Community Center").waitFor();
  assert.match(
    await p.locator(".event-review-venue").textContent(),
    /24033 Cinco Ranch Blvd, Katy, TX 77494/
  );
  await p.getByRole("button", { name: "Publish event" }).click();
  const event = await p.evaluate(() => state.events.find(e => e.title === "Reading club"));
  assert.equal(event.venueName, "Cinco Ranch Community Center");
  assert.equal(event.address.street, "24033 Cinco Ranch Blvd");
  assert.equal(event.addressPoint, null);
  const calendar = p.waitForEvent("download");
  await p.evaluate(id => downloadICS(eventById(id)), event.id);
  const text = await require("node:fs/promises").readFile(await (await calendar).path(), "utf8");
  assert.ok(text.includes("LOCATION:Cinco Ranch Community Center — 24033 Cinco Ranch Blvd"));
  await p.locator('[data-act=editEvent][data-id="' + event.id + '"]').click();
  assert.equal(await p.inputValue("#ef-venue"), event.venueName);
  await p.fill("#ef-venue", "");
  await p.getByRole("button", { name: "Save changes", exact: true }).click();
  await p.getByRole("button", { name: "Confirm changes", exact: true }).click();
  const edited = await p.evaluate(id => eventById(id), event.id);
  assert.equal(edited.location, "24033 Cinco Ranch Blvd, Katy, TX 77494");
  assert.deepEqual(edited.address, event.address);
  assert.equal(await p.locator("body").evaluate(el => el.scrollWidth <= innerWidth), true);
});

test("Maya demonstrates both club roles and live join codes never leave the demo", async t => {
  const p = await hostedPage(t, "#demo");
  await p.waitForSelector(".pv-sidebar");
  p.setDefaultTimeout(7500);
  await p.evaluate(() => handlers.nav("manage"));
  const hosa = p.locator(".admin-club").filter({ hasText: "HOSA" });
  const nhs = p.locator(".admin-club").filter({ hasText: "National Honor Society" });
  assert.match(await hosa.textContent(), /Private club · Officer/);
  assert.match(await nhs.textContent(), /Private club · Owner/);
  assert.equal(await hosa.locator("[data-act=archiveClub]").count(), 0);
  assert.equal(await nhs.locator("[data-act=archiveClub]").count(), 1);
  assert.deepEqual(
    await p.evaluate(() =>
      state.clubs.map(c =>
        clubMembers(c.id)
          .filter(m => m.role === "owner")
          .map(m => m.userId)
      )
    ),
    [[1], [2]]
  );
  await p.evaluate(() => {
    confirmArchiveClub(1);
    window.joinRequests = 0;
    const call = Cloud.workspace.bind(Cloud);
    Cloud.workspace = (action, ...args) => {
      if (action === "joinClub") window.joinRequests++;
      return call(action, ...args);
    };
    handlers.nav("clubs");
  });
  assert.equal(await p.locator("#action-confirmation[open]").count(), 0);
  await p.locator("#join-another-club summary").click();
  await p.fill("#jc-code", "ABC-123456789ABC");
  await p.locator("#joinForm button").click();
  assert.match(await p.locator("#e-code").textContent(), /Only demo codes/);
  assert.deepEqual(await p.evaluate(() => [joinRequests, membershipsOf(2).length]), [0, 2]);
});

test("phone roster supports day-of check-in, undo, no-show, bulk review and persistent attendance", async t => {
  const p = await hostedPage(t, "#demo");
  await p.waitForSelector(".pv-sidebar");
  await p.setViewportSize({ width: 360, height: 770 });
  const today = await p.evaluate(() => {
    handlers.nav("events");
    const future = state.events.find(e => e.clubId === 2 && e.date > TODAY);
    handlers.goCheckin(null, future.id);
    return state.events.find(e => e.clubId === 2 && e.date === TODAY).id;
  });
  assert.equal(await p.locator("[data-act=allPresent],[data-act=mark],#walkinForm").count(), 0);
  assert.match(await p.locator(".roster-tools").textContent(), /Check-in opens/);
  await p.keyboard.press("Escape");
  if (!(await p.locator('[data-act=goCheckin][data-id="' + today + '"]').count()))
    await p.locator("[data-act=evtab][data-v=past]").click();
  await p.locator('[data-act=goCheckin][data-id="' + today + '"]').click();
  const marks = key => p.locator('[data-act=mark][data-v="' + key + '"]');
  await marks("attended").first().click();
  await marks("registered").first().click();
  await marks("no-show").first().click();
  await marks("attended").first().click();
  assert.equal(await marks("attended").count(), 1);
  const bulk = p.getByRole("button", { name: "Check in all" });
  await bulk.click();
  await p.getByRole("heading", { name: "Check in 1 volunteer?" }).waitFor();
  await p.keyboard.press("Escape");
  assert.equal(await marks("attended").count(), 1);
  await bulk.click();
  await p.locator("#confirm-action").click();
  assert.equal(await bulk.count(), 0);
  assert.deepEqual(
    await p.evaluate(
      id =>
        activeRegs(id)
          .map(r => r.status)
          .sort(),
      today
    ),
    ["attended", "attended", "no-show"]
  );
  assert.equal(
    await p.evaluate(() =>
      [document.body, document.querySelector(".modal"), document.querySelector(".roster-table")].some(
        el => el.scrollWidth > el.clientWidth + 1
      )
    ),
    false
  );
  assert.deepEqual(
    await p.evaluate(
      id =>
        demoWorkspace()
          .regs.filter(r => r.eventId === id)
          .map(r => r.status)
          .sort(),
      today
    ),
    ["attended", "attended", "no-show"]
  );
});

test("closing NHS resolves obligations before typed confirmation and retains personal service after re-entry", async t => {
  const p = await hostedPage(t, "#demo");
  await p.waitForSelector(".pv-sidebar");
  p.setDefaultTimeout(7500);
  await p.evaluate(() => handlers.nav("manage"));
  const menu = p.locator(".admin-club").filter({ hasText: "National Honor Society" }).locator("summary");
  const open = async () => {
    if (!(await menu.evaluate(el => el.parentElement.open))) await menu.click();
    await p.locator('[data-act=archiveClub][data-id="2"]').click();
  };
  await open();
  assert.match(await p.locator("#confirmation-effect").textContent(), /pending hour/);
  assert.equal(await p.locator("#delete-club-name").count(), 0);
  await p.locator("#confirm-action").click();
  await p.locator("[data-act=approveHourBatch]").first().click();
  await p.locator("#confirm-action").click();
  await p.evaluate(() => handlers.nav("manage"));
  await open();
  assert.match(await p.locator("#confirmation-effect").textContent(), /upcoming/);
  await p.locator("#confirm-action").click();
  const upcoming = await p.evaluate(() =>
    state.events.filter(e => e.clubId === 2 && !eventHasEnded(e)).map(e => e.id)
  );
  for (const id of upcoming) {
    await p.locator('[data-act=moreInfo][data-id="' + id + '"]').click();
    await p.locator(".event-details summary").click();
    await p.locator("[data-act=deleteEvent]").click();
    await p.locator("#confirm-action").click();
  }
  const before = await p.evaluate(() => {
    handlers.nav("manage");
    return state.users.map(u => userStats(u.id).hours);
  });
  await open();
  await p.fill("#delete-club-name", "Not this club");
  await p.locator("#confirm-action").click();
  assert.match(await p.locator("#confirmation-error").textContent(), /exactly/);
  await p.keyboard.press("Escape");
  assert.equal(await p.evaluate(() => !!clubById(2)), true);
  await open();
  await p.fill("#delete-club-name", "National Honor Society");
  await p.locator("#confirm-action").click();
  assert.equal(await p.locator(".admin-club").count(), 1);
  assert.deepEqual(
    await p.evaluate(() => {
      Cloud.enterDemo();
      return state.users.map(u => userStats(u.id).hours);
    }),
    before
  );
  assert.equal(
    await p.evaluate(
      () =>
        !!clubById(2) ||
        !!state.clubCodes[2] ||
        clubMembers(2).length > 0 ||
        state.events.some(e => e.clubId === 2)
    ),
    false
  );
  await p.evaluate(() => handlers.nav("hours"));
  await p.locator("#hours-expand").click();
  assert.ok((await p.locator('#hours-record a[href="mailto:nhs@example.org"]').count()) > 0);
});
