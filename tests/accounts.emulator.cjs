// Exercise the web forms against Firebase Authentication and Firestore with the project's rules.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const helper = require("./browser-helpers.cjs");
const project = "demo-volunteerhub";
const authOrigin = "http://127.0.0.1:9099";
const projectEndpoint = authOrigin + "/emulator/v1/projects/" + project;
const sdk = path.dirname(require.resolve("firebase/package.json"));
const html = fs.readFileSync(path.resolve(__dirname, "../volunteerhub-web/vh-web/index.html"), "utf8");
test.before(async () => {
  const reset = await fetch(
    "http://127.0.0.1:8875/emulator/v1/projects/" + project + "/databases/(default)/documents",
    { method: "DELETE" }
  );
  assert.equal(reset.status, 200, "Start the local Firestore emulator before running the account suite");
  await helper.start();
});
test.after(helper.stop);

async function connectedPage(t, invite) {
  const page = await helper.page(t);
  const errors = [];
  page.on("console", msg => {
    if (msg.type() === "error")
      errors.push([msg.text().slice(0, 180), new URL(msg.location().url || page.url()).pathname]);
  });
  t.after(() => assert.deepEqual(errors, [], "No console errors in the connected app"));
  const site = invite || page.url();
  await page.context().grantPermissions(["local-network-access"], { origin: site });
  await page.route(
    url => url.origin === new URL(site).origin && url.pathname === "/",
    route =>
      route.fulfill({
        contentType: "text/html",
        body: html.replace(
          "connect-src 'self'",
          "connect-src 'self' http://127.0.0.1:8875 http://127.0.0.1:9099 http://127.0.0.1:5001"
        ),
      })
  );
  await page.route("**/fixture-sdk/*", route =>
    route.fulfill({
      path: path.join(sdk, path.basename(new URL(route.request().url()).pathname)),
      contentType: "application/javascript",
    })
  );
  await page.route("**/js/firebase-config.js", route =>
    route.fulfill({
      contentType: "application/javascript",
      body: `
    window.FIREBASE_CONFIG = {projectId:"${project}",apiKey:"fixture-api-key",appId:"1:123:web:fixture",authDomain:"localhost"};
    window.VOLUNTEERHUB_WORKSPACE_URL = "http://127.0.0.1:5001/api";
    window.FIREBASE_SDK_BASE = "/fixture-sdk/";
    window.FIREBASE_EMULATOR = (auth, fs) => {
      auth.useEmulator("${authOrigin}", {disableWarnings:true});
      fs.useEmulator("127.0.0.1",8875);
    };
  `,
    })
  );
  await page.goto(site);
  await page.waitForFunction(() => Cloud.ready);
  return page;
}

async function signIn(page, email, password) {
  if (!(await page.locator("#loginForm").count()))
    await page.locator('.public-header a[href="#login"]').click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.locator('#loginForm button[type="submit"]').click();
}

test("one account survives sign-out and a fresh browser, verifies its email, and books an event", async t => {
  const email = "member-" + randomUUID() + "@example.invalid",
    password = "Service8";
  const page = await connectedPage(t);
  await page.locator('.landing-actions a[href="#signup"]').click();
  assert.equal(await page.locator('#signupForm [name="role"]').count(), 0);
  await page.locator("#su-name").fill("River Park");
  await page.locator("#su-email").fill(email);
  await page.waitForFunction(() => Cloud.ready && !Cloud.loadPhase);
  await page.locator("#su-pass").fill(password.slice(0, -1));
  await page.locator("#su-pass2").fill(password.slice(0, -1));
  assert.equal(await page.locator("#su-waiver").count(), 0);
  await page.locator('#signupForm button[type="submit"]').click();
  await page.locator("#e-password").waitFor();
  assert.match(await page.locator("#e-password").textContent(), /8/);
  await page.locator("#su-pass").fill(password);
  await page.locator("#su-pass2").fill(password);
  await page.locator("#su-age").check();
  assert.equal(await page.locator("#su-waiver").count(), 0);
  await page.locator('#signupForm button[type="submit"]').click();
  const heading = "Verify your email";
  await page.getByRole("heading", { name: heading }).waitFor();
  await page.waitForFunction(() => !Cloud.creatingProfile && !!Cloud.pendingProfile);
  const profile = await page.evaluate(async () =>
    (await Cloud.fs.doc("users/" + Cloud.auth.currentUser.uid).get({ source: "server" })).data()
  );
  assert.equal(profile.name, "River Park");
  assert.equal(profile.waiverAt, undefined);
  assert.equal(profile.ageConfirmed, true);
  assert.equal(profile.role, undefined);
  assert.equal(profile.email, email);
  assert.equal(profile.verified, false);
  assert.equal(profile.admin, undefined);
  assert.ok(!Object.keys(profile).some(key => /password|passHash|passSalt/i.test(key)));
  assert.equal(await page.evaluate(() => localStorage.getItem(KEY)), null);
  assert.equal(await page.getByRole("navigation", { name: "Main", exact: true }).count(), 0);
  assert.deepEqual(
    await page.evaluate(() => ({
      users: state.users,
      events: state.events,
      hours: state.hourLogs,
      clubs: state.clubs,
      notices: state.notices,
    })),
    { users: [], events: [], hours: [], clubs: [], notices: [] }
  );
  assert.equal(await page.getByText("Maya Chen", { exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => DB.live), false);
  await page.reload();
  await page.getByRole("heading", { name: heading }).waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: "Sign in" }).waitFor();

  const fresh = await connectedPage(t);
  await signIn(fresh, email, password);
  await fresh.getByRole("heading", { name: heading }).waitFor();
  assert.equal(await fresh.evaluate(() => Cloud.auth.currentUser.uid), profile.id);
  await fresh.getByRole("button", { name: "Send verification email" }).click();
  await fresh.getByRole("button", { name: "Resend email" }).waitFor();
  const { oobCodes } = await fetch(projectEndpoint + "/oobCodes").then(r => r.json());
  const code = oobCodes.find(entry => entry.email === email && entry.requestType === "VERIFY_EMAIL");
  assert.ok(code, "The local Firebase mail transport received a verification link");
  const verified = await fetch(
    authOrigin + "/identitytoolkit.googleapis.com/v1/accounts:update?key=fixture-api-key",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ oobCode: code.oobCode }),
    }
  );
  assert.equal(verified.status, 200);
  await fresh.getByRole("button", { name: "Check verification" }).click();
  await fresh.waitForFunction(() => DB.live && !Cloud.loadPhase && !Sync.outstanding().length);
  assert.equal(await fresh.evaluate(() => currentUser().id), profile.id);
  assert.equal(await fresh.locator('.rail [data-v="events"]').count(), 0);
  assert.equal(await fresh.locator('.rail [data-v="settings"]').count(), 0);
  assert.equal(
    await fresh.evaluate(() => state.events.length),
    0,
    "New accounts have no events before real shifts are posted"
  );
  await fresh.getByText("No upcoming shifts.", { exact: true }).waitFor();
  await fresh.locator('a[data-v="profile"]:visible').click();
  await fresh.locator("#p-name").fill("River Updated");
  await fresh.locator("#p-email").fill("alternate@example.invalid");
  await fresh.locator("#p-location").fill("02108");
  await fresh.locator("#p-hour-goal").fill("42");
  await fresh.getByRole("button", { name: "Save profile" }).click();
  await fresh.waitForFunction(() => currentUser().contactEmail === "alternate@example.invalid");
  assert.equal(await fresh.evaluate(() => Cloud.auth.currentUser.email), email);
  assert.equal(
    await fresh.evaluate(async () =>
      (await Cloud.fs.doc("users/" + Cloud.auth.currentUser.uid).get({ source: "server" })).get("hourGoal")
    ),
    42
  );
  await fresh.getByRole("button", { name: "Change password" }).click();
  await fresh.locator("#current-password").fill(password);
  const changedPassword = password + "Changed";
  await fresh.locator("#new-password").fill(changedPassword);
  await fresh.locator("#confirm-password").fill(changedPassword);
  await fresh.getByRole("button", { name: "Save password" }).click();
  await fresh.getByText("Password changed.", { exact: true }).waitFor();
  await fresh.locator("#main [data-act=logout]").click();
  await signIn(fresh, email, changedPassword);
  await fresh.waitForFunction(() => DB.live && currentUser()?.name === "River Updated");
  await fresh.locator('.rail a[data-v="find"]').click();
  await fresh.getByRole("heading", { name: "No upcoming public shifts" }).waitFor();
  await bookLiveShift(fresh, profile.id);
  await openClubSignUp(t, fresh);
});

test("an existing sign-in with an interrupted profile can complete setup and recover", async t => {
  const email = "recovery-" + randomUUID() + "@example.invalid",
    password = "Account-" + randomUUID();
  const created = await fetch(
    authOrigin + "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fixture-api-key",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    }
  );
  assert.equal(created.status, 200);
  const page = await connectedPage(t);
  await signIn(page, email, password);
  await page.getByRole("heading", { name: "Finish your profile" }).waitFor();
  assert.equal(await page.locator("#su-waiver").count(), 0);
  await page.locator("#su-name").fill("Morgan Hill");
  await page.locator("#su-age").check();
  await page.getByRole("button", { name: "Save profile" }).click();
  await page.getByRole("heading", { name: "Verify your email" }).waitFor();
  assert.equal(await page.evaluate(() => Cloud.pendingProfile.name), "Morgan Hill");
});

// Publish a single synthetic shift in the loopback emulator, then use the normal volunteer UI.
async function bookLiveShift(page, uid) {
  const { initializeTestEnvironment } = require("@firebase/rules-unit-testing");
  const { doc, writeBatch } = require("firebase/firestore");
  const env = await initializeTestEnvironment({
    projectId: project,
    firestore: { host: "127.0.0.1", port: 8875 },
  });
  const date = await page.evaluate(() => ({ today: TODAY, next: addDays(8) }));
  const event = {
    discoverable: true,
    id: 701,
    postedBy: "fixture-organizer",
    postedAt: date.today,
    updatedAt: date.today,
    title: "Saturday pantry packing",
    category: "Food Pantry",
    date: date.next,
    start: "09:00",
    end: "10:00",
    location: "Pantry",
    slots: 5,
    skills: [],
    desc: "Pack groceries for neighbors.",
    clubId: null,
  };
  const fixtures = [
    ["events/701", event],
    ["events/702", { ...event, id: 702, title: "Old sample pantry event", sample: true }],
    [
      "organizers/fixture-organizer",
      { id: event.postedBy, name: "Pat Green", org: "Pantry", verified: true },
    ],
    [
      "notices/visit",
      {
        id: "visit",
        userId: uid,
        text: "Your pantry team is ready.",
        at: new Date().toISOString(),
        read: false,
        clubId: null,
      },
    ],
  ];
  try {
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore(),
        batch = writeBatch(db);
      fixtures.forEach(([path, record]) => batch.set(doc(db, path), record));
      await batch.commit();
    });
    await page.locator('.rail a[data-v="find"]').click();
    await page.getByRole("switch", { name: "Filter by location" }).check();
    await page.locator("#f-radius").selectOption("any");
    await page.locator("#f-q").fill("pantry");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("button", { name: "Sign up for Saturday pantry packing" }).waitFor();
    assert.equal(await page.getByText("Old sample pantry event", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Sign up for Saturday pantry packing" }).click();
    assert.equal(await page.locator("#signup-waiver").count(), 0);
    await page.getByRole("button", { name: "Confirm sign-up" }).click();
    await page.waitForFunction(() => myReg(currentUser().id, 701)?.status === "registered");
    await page.locator('.rail a[data-v="shifts"]').click();
    await page.getByText(event.title, { exact: true }).first().waitFor();
    await page.locator('.rail a[data-v="clubs"]').click();
    await page.getByRole("heading", { name: "Memberships", exact: true }).waitFor();
    await page.locator('.rail a[data-v="news"]').click();
    await page.locator(".message-note").filter({ hasText: "Your pantry team is ready." }).waitFor();
    await page.reload();
    await page.waitForFunction(() => DB.live && !Sync.outstanding().length);
    assert.equal(await page.evaluate(() => myReg(currentUser().id, 701)?.status), "registered");
    assert.equal(await page.evaluate(() => ui.view), "news");
    assert.equal(await page.getByText(/demo activity is fictional|fictional sample records/i).count(), 0);
    assert.deepEqual(await page.evaluate(() => Sync.history), []);
  } finally {
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore(),
        batch = writeBatch(db);
      fixtures.forEach(([path]) => batch.delete(doc(db, path)));
      batch.delete(doc(db, "regs/701_" + uid));
      await batch.commit();
    });
    await env.cleanup();
  }
}

// A separate phone context has no shared cookies, local sample data, or Firebase session.
async function openClubSignUp(t, page) {
  const adminRequire = require("node:module").createRequire(require.resolve("../package.json"));
  const { initializeApp, deleteApp } = adminRequire("firebase-admin/app");
  const observer = initializeApp({ projectId: project }, "qr-test");
  t.after(() => deleteApp(observer));
  const auth = adminRequire("firebase-admin/auth").getAuth(observer);
  const db = adminRequire("firebase-admin/firestore").getFirestore(observer);
  const password = "Volunteer2";
  const account = await auth.createUser({
    email: `qr-${randomUUID()}@example.org`,
    emailVerified: true,
    password,
  });
  await db.doc("users/" + account.uid).set({
    id: account.uid,
    name: "Robin Member",
    email: account.email,
    phone: "",
    skills: [],
    availability: [],
    verified: false,
    toured: true,
  });
  const privateClubs = await page.evaluate(async () => {
    const out = [];
    for (const [short, name] of [
      ["RBC", "River Book Club"],
      ["RTC", "River Trail Club"],
    ]) {
      const id = DB.newId("clubs");
      await Cloud.workspace("createClub", {
        id,
        short,
        name,
        visibility: "private",
        contact: "clubs@example.org",
        about: "Student volunteers doing service in the community.",
      });
      out.push(id);
    }
    return out;
  });
  // The next UI flow takes place in a fresh rate window.
  const counters = await db.collection("requestLimits").limit(300).get();
  await Promise.all(counters.docs.map(row => row.ref.update({ minute: 0 })));
  const codes = await Promise.all(privateClubs.map(id => db.doc("clubSecrets/" + id).get()));
  assert.notEqual(codes[0].get("code"), codes[1].get("code"));
  await page.locator('.rail a[data-v="manage"]').click();
  await page.locator('[data-act="newClub"]').click();
  await page.locator('#clubForm [value="public"]').check();
  await page.locator('#clubForm [type="submit"]').click();
  await page.locator("#cl-name").fill("Community Garden");
  await page.locator("#cl-contact").fill("garden@example.org");
  await page.locator("#cl-about").fill("Grow produce for local families at the school garden.");
  await page.locator('#clubForm [type="submit"]').click();
  await page.locator('#clubForm [type="submit"]').click();
  await page
    .locator(".admin-club")
    .filter({ hasText: "Community Garden" })
    .locator('[data-act="clubEvents"]')
    .click();
  await page.locator('[data-act="newClubEvent"]').click();
  await page.locator("#ef-title").fill("Garden planting");
  await page.locator("#ef-desc").fill("Help prepare the vegetable beds and plant seeds.");
  await page.getByRole("button", { name: "Continue to location" }).click();
  // A public street range still resolves when online geocoding has no results.
  await page.route("**/api/lookupEventAddress", route =>
    route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: { items: [] } })
  );
  await page.locator("#ef-loc").fill("24033 Cinco Ranch Boulevard");
  await page.waitForFunction(() => document.getElementById("ef-zip").value === "77494");
  await page.fill("#ef-venue", "Garden Pavilion");
  await page.getByRole("button", { name: "Review event" }).click();
  await page.getByRole("button", { name: "Publish event" }).click();
  await page.waitForFunction(
    () => document.querySelector('.admin-events [data-act="shareEvent"]') || Sync.history.length
  );
  assert.deepEqual(
    await page.evaluate(() => Sync.history),
    [],
    "A new shift must sync before opening its roster or QR"
  );
  await page.locator('.admin-events [data-act="shareEvent"]').click();
  const link = await page.locator("#share-link").inputValue();
  assert.equal(new URL(link).searchParams.has("sample"), false);
  await page.keyboard.press("Escape");
  const phone = await connectedPage(t, link);
  await phone.setViewportSize({ width: 375, height: 812 });
  await phone.getByRole("heading", { name: "Garden planting" }).waitFor();
  await phone
    .getByText("Garden Pavilion — 24033 Cinco Ranch Blvd, Katy, TX 77494", { exact: true })
    .waitFor();
  await phone.locator("#eg-name").fill("Robin Park");
  await phone.locator("#eg-email").fill(account.email);
  await phone.locator("#eg-age").check();
  await phone.locator("#eventGuestForm [name=comments]").fill("Guest comment");
  await phone.locator('#eventGuestForm [type="submit"]').click();
  await phone.getByRole("heading", { name: "You’re signed up" }).waitFor();
  await page.waitForFunction(() =>
    state.events.some(e => e.title === "Garden planting" && e.registeredCount === 1)
  );
  assert.equal(
    await page.evaluate(() => state.regs.some(r => r.guestEmail)),
    false,
    "An event count does not preload guest contacts"
  );
  await page.locator('.admin-events [data-act="goCheckin"]').click();
  await page.waitForFunction(
    email =>
      state.regs.some(
        r => r.guestEmail === email && r.guestName === "Robin Park" && r.comments === "Guest comment"
      ),
    account.email
  );
  const member = await connectedPage(t, link);
  await member.getByRole("link", { name: "Sign up with my Altruit account" }).click();
  await member.reload();
  assert.equal(new URL(member.url()).searchParams.has("shift"), false);
  await member.getByRole("link", { name: "Back to event sign-up" }).waitFor();
  await signIn(member, account.email, password);
  await member.getByText(/Signing up as/).waitFor();
  await member.getByRole("button", { name: "Use guest sign-up" }).click();
  await member.locator("#eg-email").waitFor();
  assert.equal(await member.locator("#eg-email").inputValue(), "");
  await member.getByRole("button", { name: "Sign up with my Altruit account" }).click();
  await member.getByText(/Signing up as/).waitFor();
  await member.locator("#eventGuestForm [name=comments]").fill("Account comment");
  await member.locator('#eventGuestForm [type="submit"]').click();
  await member.getByRole("heading", { name: "You’re signed up" }).waitFor();
  await page.waitForFunction(
    uid => state.regs.some(r => r.userId === uid && !r.guestEmail && r.comments === "Account comment"),
    account.uid
  );
  await page.getByText("Robin Park", { exact: true }).first().waitFor();
  await page.getByText("Robin Member", { exact: true }).first().waitFor();
  await member.locator('[data-act="exitWorkspaceInvite"]').first().click();
  await member.locator('.rail a[data-v="clubs"]').click();
  await member.locator("#jc-code").fill(codes[1].get("code"));
  await member.locator("#joinForm button[type=submit]").click();
  await member.getByRole("heading", { name: "River Trail Club", exact: true }).waitFor();
  assert.deepEqual(
    (await db.collection("memberships").where("userId", "==", account.uid).get()).docs.map(doc =>
      doc.get("clubId")
    ),
    [privateClubs[1]]
  );
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !state.regs.some(r => r.guestEmail) && !Cloud.rosters.size);
  assert.deepEqual(await page.evaluate(() => Sync.history), []);
  const memberships = await page.evaluate(() =>
    clubsOf(currentUser().id)
      .map(club => club.id)
      .sort((a, b) => a - b)
  );
  assert.deepEqual(
    memberships,
    privateClubs.toSorted((a, b) => a - b)
  );

  const club = privateClubs[1];
  await member.locator('.rail a[data-v="clubs"]').click();
  await member.locator('.subtabs a[data-v="club-hours-' + club + '"]').click();
  await member.waitForFunction(() => ui.view.startsWith("club-hours-"));
  await page.locator('.rail a[data-v="news"]').click();
  await page.locator('.subtabs a[data-v="updates"]').click();
  await page.getByRole("button", { name: "Write club announcement" }).click();
  if (await page.locator("#broadcast-club").count())
    await page.locator("#broadcast-club").selectOption(String(club));
  await page.locator("#broadcast-body").fill("Please meet in the library.");
  await page.locator("#clubBroadcastForm [type=submit]").click();
  await page.locator("#confirm-action").click();
  await page.locator("#clubBroadcastForm").waitFor({ state: "hidden" });
  await member.locator(".rail a[data-v=news]").click();
  await member.locator("[id^=message-club-] summary").first().click();
  await member.getByText("Please meet in the library.", { exact: true }).waitFor();
  await page.locator(".rail a[data-v=manage]").click();
  await page.locator(".subtabs a[data-v=members]").click();
  await page.locator('[data-act=pickClub][data-id="' + club + '"]').click();
  const row = page.locator("tr").filter({ hasText: "Robin Member" });
  await row.locator("[data-act=clubCredit]").click();
  await page.locator("#credit-hours").fill("2.25");
  await page.locator("#credit-activity").fill("Sorted donations in the library.");
  await page.locator("#clubCreditForm [type=submit]").click();
  await page.locator("#confirm-action").click();
  await member.waitForFunction(() => state.hourLogs.some(r => r.status === "approved" && r.hours === 2.25));
  await row.locator("[data-act=membershipConfirm]").click();
  await page.locator("#confirm-action").click();
  await member.waitForFunction(id => !membershipOf(id, currentUser().id), club);
  assert.equal((await db.doc("clubs/" + club).get()).get("totalHours"), 2.25);
  assert.deepEqual(await page.evaluate(() => Sync.history), []);
}
