const test = require("node:test");
const assert = require("node:assert/strict");
const helper = require("./browser-helpers.cjs");

test.before(helper.start);
test.after(helper.stop);

// Drive the Firebase compat boundary. Queries emit cache and server snapshots
// independently, and writes can be observed locally before they are acknowledged.
function installFirebaseMock() {
  const listeners = new Map(),
    reads = new Map(),
    counts = new Map(),
    deferred = new Set();
  function ref(path, filter = null) {
    return {
      path,
      doc: id => ref(`${path}/${id}`),
      where: (field, op, value) => ref(path, [field, op, value]),
      get() {
        mock.singleReads++;
        return new Promise(resolve => reads.set(path, resolve));
      },
      onSnapshot(options, next, error) {
        if (typeof options === "function") {
          error = next;
          next = options;
        }
        const key = filter ? path + "|" + JSON.stringify(filter) : path;
        const listener = { next, error, filter };
        listeners.set(key, listener);
        counts.set(path, (counts.get(path) || 0) + 1);
        return () => {
          if (listeners.get(key) === listener) listeners.delete(key);
        };
      },
    };
  }
  const auth = {
    currentUser: null,
    async setPersistence() {},
    onAuthStateChanged(next) {
      this.notify = next;
    },
    signInWithEmailAndPassword() {
      mock.signIns++;
      return new Promise((resolve, reject) => {
        mock.resolveSignIn = resolve;
        mock.rejectSignIn = reject;
      });
    },
    async signOut() {
      this.currentUser = null;
      this.notify(null);
    },
  };
  const mock = {
    signIns: 0,
    batches: [],
    singleReads: 0,
    ready: () => !!auth.notify,
    signedOut: () => auth.notify(null),
    user(id, emailVerified = true) {
      auth.currentUser = {
        uid: String(id),
        emailVerified,
        email: "person@example.org",
        async reload() {
          this.emailVerified = mock.emailVerified;
        },
        async getIdToken() {},
        async sendEmailVerification() {},
      };
      auth.notify(auth.currentUser);
    },
    listens: path => counts.get(path) || 0,
    defer: path => deferred.add(path),
    fail(path, code) {
      for (const [key, listener] of listeners) {
        if (key !== path && !key.startsWith(path + "|")) continue;
        listeners.delete(key); // A Firestore listener terminates after a permission error.
        listener.error({ code });
      }
      deferred.delete(path);
    },
    doc(path, record, fromCache = false) {
      const snapshot = { exists: !!record, metadata: { fromCache }, data: () => structuredClone(record) };
      if (reads.has(path)) {
        reads.get(path)(snapshot);
        reads.delete(path);
      } else listeners.get(path).next(snapshot);
    },
    push(path, records, { fromCache = false, pending = [] } = {}) {
      if (deferred.has(path)) return;
      for (const [key, listener] of listeners) {
        if (key !== path && !key.startsWith(path + "|")) continue;
        const scoped = records.filter(record => {
          if (!listener.filter) return true;
          const [field, op, value] = listener.filter;
          return op === "array-contains" ? record[field]?.includes(value) : record[field] === value;
        });
        listener.next({
          metadata: { fromCache, hasPendingWrites: pending.length > 0 },
          docs: scoped.map(record => ({
            id: String(record.id),
            metadata: { hasPendingWrites: pending.includes(record.id) },
            data: () => structuredClone(record),
          })),
        });
      }
    },
  };
  window.firebaseMock = mock;
  window.firebase = {
    initializeApp() {},
    auth: () => auth,
    firestore: () => ({
      settings: value => {
        mock.settings = value;
      },
      clearPersistence: async () => {},
      doc: ref,
      collection: ref,
    }),
  };
  window.firebase.auth.Auth = { Persistence: { SESSION: "session" } };
  window.firebase.firestore.FieldValue = { serverTimestamp: () => "fixture-timestamp" };
}

async function livePage(t, options) {
  const page = await helper.page(t, options);
  await page.clock.install();
  await page.addInitScript(installFirebaseMock);
  await page.route("**/js/firebase-config.js", r =>
    r.fulfill({
      contentType: "text/javascript",
      body: 'window.FIREBASE_CONFIG={apiKey:"fixture"}; window.FIREBASE_SDK_BASE="/firebase-fixture/";',
    })
  );
  await page.route("**/firebase-fixture/**", r => r.fulfill({ contentType: "text/javascript", body: "" }));
  await page.reload();
  await page.waitForFunction(() => firebaseMock.ready());
  return page;
}

function initialRecords(role) {
  const sample = seed();
  if (role === "coordinator") ui.view = "events";
  const me = { ...sample.users.find(u => u.role === role), id: `live-${role}`, toured: true };
  const source = sample.events.find(e => e.date > TODAY);
  const organizer =
    role === "coordinator" ? me : sample.users.find(u => u.role === "coordinator" && u.verified);
  const events = [
    {
      ...source,
      discoverable: true,
      version: 1,
      id: 901,
      slots: 5,
      postedBy: organizer.id,
      clubId: null,
      skills: me.skills,
    },
    {
      ...source,
      discoverable: true,
      version: 1,
      id: 902,
      date: TODAY,
      slots: 5,
      postedBy: organizer.id,
      clubId: null,
      skills: me.skills,
    },
  ];
  const roster = [3, 4].map((userId, k) => ({
    id: 801 + k,
    userId,
    eventId: 902,
    status: "registered",
    hours: 0,
  }));
  firebaseMock.doc("settings/org", null);
  firebaseMock.user(me.id);
  firebaseMock.doc(`users/${me.id}`, me);
  firebaseMock.push(`users/${me.id}/eventMail`, []);
  firebaseMock.push("directory", sample.users);
  Cloud.workspace = (action, data) => {
    if (action === "lookupEventAddress")
      return Promise.resolve({
        items: [
          {
            address: { street: "110 Main Street", city: "Boston", state: "MA", zip: "02108" },
            proof: "fixture.signature",
          },
        ],
      });
    if (action === "clubAnnouncementList") return Promise.resolve({ items: [] });
    if (["positions", "myEvents", "readInbox"].includes(action)) return Promise.resolve([]);
    const record =
      action === "register"
        ? {
            id: data.eventId + "_" + me.id,
            userId: me.id,
            eventId: data.eventId,
            status: "registered",
            hours: 0,
          }
        : null;
    return new Promise((resolve, reject) =>
      firebaseMock.batches.push({
        action,
        data,
        record,
        resolve: () => resolve(record || { ok: true }),
        reject,
      })
    );
  };
  for (const name of [
    "events",
    "regs",
    "announcements",
    "notices",
    "concerns",
    "clubs",
    "memberships",
    "hourLogs",
    "users",
    "organizers",
    "invites",
  ]) {
    const records = {
      events,
      regs: role === "coordinator" ? roster : [],
      users: sample.users,
      organizers: sample.users.filter(user => user.role === "coordinator"),
    };
    firebaseMock.push(name, records[name] || []);
  }
}

test("a first visit can start, skip, and replay the tour while records sync", async t => {
  const page = await livePage(t, { viewport: { width: 390, height: 840 } });
  await page.evaluate(() => {
    const me = { ...seed().users.find(u => u.role === "volunteer"), id: "first-visit", toured: false };
    firebaseMock.doc("settings/org", null);
    firebaseMock.user(me.id);
    firebaseMock.doc("users/" + me.id, me);
  });
  await page.getByRole("button", { name: "Skip tour" }).waitFor();
  assert.match(await page.locator(".pv-greeting h1").textContent(), /^Welcome, /);
  assert.ok(
    await page
      .getByRole("link", { name: "Find opportunities", exact: true })
      .evaluate(el => el.getBoundingClientRect().bottom < innerHeight)
  );
  assert.ok(await page.evaluate(() => Sync.outstanding().length > 0));
  await page.getByRole("button", { name: "Skip tour" }).click();
  await page.locator("#tour-card").waitFor({ state: "detached" });
  await page.getByRole("link", { name: "Help", exact: true }).click();
  await page.getByRole("button", { name: "Take the tour" }).click();
  await page.locator("#tour-card").waitFor();
});

test("account startup and workspace hold empty cache results and recover without extra requests", async t => {
  const page = await livePage(t, { reducedMotion: "reduce", viewport: { width: 390, height: 840 } });
  assert.match(await page.locator("h1").textContent(), /Do good close to home/);
  assert.equal(await page.locator(".load-status").count(), 0, "The public landing page stays available");
  await page.locator('.public-header a[href="#login"]').click();
  assert.equal(await page.locator('#loginForm [type="submit"]').isDisabled(), true);
  await page.clock.fastForward(250);
  assert.match(await page.locator("#connection-status").textContent(), /Connecting to Altruit sign-in/);
  await page.evaluate(() => {
    const me = { ...seed().users.find(u => u.role === "volunteer"), id: "live-volunteer", toured: true };
    window.fixtureUser = me;
    firebaseMock.user(me.id);
    firebaseMock.doc(`users/${me.id}`, me, true);
  });
  await page.clock.fastForward(250);
  assert.match(await page.locator("#connection-status").textContent(), /Opening your Altruit profile/);
  await page.evaluate(() => {
    const me = window.fixtureUser;
    firebaseMock.doc(`users/${me.id}`, me);
    firebaseMock.push(`users/${me.id}/eventMail`, []);
    firebaseMock.push("events", [], { fromCache: true });
  });
  await page.clock.fastForward(350);
  const sidebar = page.locator(".pv-sidebar");
  assert.equal(await sidebar.evaluate(element => element.inert), false);
  await page.locator('.rail a[data-v="find"]').click();
  assert.equal(await page.evaluate(() => ui.view), "find");
  assert.match(await page.locator(".load-status").textContent(), /Loading opportunities/);
  assert.equal(
    await page
      .locator(".load-skeleton-row span")
      .first()
      .evaluate(e => getComputedStyle(e).animationName),
    "none"
  );
  assert.equal(await page.locator("#findForm").isVisible(), true);
  assert.equal(
    await page.locator("#search-results").count(),
    0,
    "An empty cache is not an empty organization"
  );
  await page.clock.fastForward(8050);
  await page.clock.runFor(60);
  assert.match(await page.locator(".load-status").textContent(), /Still loading opportunities/);
  await page.clock.fastForward(7100);
  await page.clock.runFor(60);
  assert.match(await page.locator(".load-status").textContent(), /Couldn’t load opportunities/);
  assert.equal(await page.evaluate(() => firebaseMock.listens("events")), 1);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  assert.equal(await page.evaluate(() => firebaseMock.listens("events")), 2);
  assert.equal(await page.evaluate(() => firebaseMock.listens("notices")), 1);
  await page.getByRole("link", { name: "Help", exact: true }).click();
  await page.getByRole("heading", { name: "Help", exact: true }).waitFor();
  await page.evaluate(() => {
    for (const name of [
      "events",
      "regs",
      "announcements",
      "notices",
      "concerns",
      "clubs",
      "memberships",
      "hourLogs",
      "users",
      "organizers",
      "invites",
    ])
      firebaseMock.push(name, []);
    firebaseMock.doc("settings/org", null);
  });
  await page.clock.runFor(80);
  await page.locator('.rail a[data-v="find"]').click();
  assert.equal(await page.locator("#findForm").count(), 0);
  await page.getByRole("heading", { name: "No upcoming public shifts", exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Clear filters", exact: true }).count(), 0);
  assert.equal(await page.locator(".load-skeleton").count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

for (const timing of ["initial read", "after synchronization"]) {
  test(
    "a terminal organizer denial " + timing + " leaves other pages active and retries only the failed feed",
    async t => {
      const page = await livePage(t);
      if (timing === "initial read") await page.evaluate(() => firebaseMock.defer("organizers"));
      await page.evaluate(initialRecords, "volunteer");
      await page.evaluate(() => firebaseMock.fail("organizers", "permission-denied"));
      await page.clock.runFor(100);
      await page.locator(".pv-greeting h1").waitFor();
      assert.equal(await page.locator(".pv-footer").count(), 0);
      for (const view of ["shifts", "hours", "news", "profile", "help", "find"]) {
        await page.locator(`a[data-act="nav"][data-v="${view}"]`).first().click();
        assert.equal(await page.evaluate(() => ui.view), view);
        assert.equal(await page.locator("#main h1").isVisible(), true);
      }
      await page.locator("#main").getByRole("button", { name: "View sync details" }).click();
      assert.match(await page.locator("#modal").textContent(), /organizer verification.*permission-denied/s);
      await page.locator("#modal").getByRole("button", { name: "Retry unavailable records" }).click();
      assert.equal(await page.evaluate(() => firebaseMock.listens("organizers")), 2);
      assert.equal(await page.evaluate(() => firebaseMock.listens("regs")), 1);
      await page.evaluate(() =>
        firebaseMock.push(
          "organizers",
          seed().users.filter(u => u.role === "coordinator")
        )
      );
      await page.clock.runFor(100);
      assert.equal(await page.evaluate(() => Sync.outstanding(["organizers"]).length), 0);
      await page.locator('.rail a[data-v="find"]').click();
      await page.locator('#open-shifts button[data-act="signup"]').first().click();
      await page.getByRole("dialog", { name: "Sign up for this shift?" }).waitFor();
    }
  );
}

test("sign-in submits once, preserves input after failure and observes the Firebase rate-limit cooldown", async t => {
  const page = await livePage(t);
  await page.evaluate(() => firebaseMock.signedOut());
  await page.locator('.public-header a[href="#login"]').click();
  await page.locator("#li-email").fill("user@example.org");
  await page.locator("#li-pass").fill("demo1234");
  const submit = page.locator('#loginForm [type="submit"]');
  await submit.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => firebaseMock.signIns), 1);
  assert.equal(await submit.isDisabled(), true, "A pending submission blocks repeated sign-in");
  await page.clock.fastForward(250);
  assert.equal(await submit.textContent(), "Signing in…");
  await page.evaluate(() => firebaseMock.rejectSignIn({ code: "auth/too-many-requests" }));
  await page.waitForFunction(() => document.getElementById("li-err").textContent.includes("30 seconds"));
  assert.equal(await submit.isDisabled(), true);
  assert.equal(await page.locator("#li-email").inputValue(), "user@example.org");
  await page.clock.fastForward(30030);
  assert.equal(await submit.isEnabled(), true);
});

test("volunteer sign-up waits for confirmation, survives a redraw and suppresses duplicate writes", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "volunteer");
  await page.locator(".rail [data-v=find]").click();
  const signUp = page.locator('#open-shifts [data-act="signup"]').first();
  const eventId = Number(await signUp.getAttribute("data-id"));
  await signUp.focus();
  await page.keyboard.press("Enter");
  const prompt = page.getByRole("dialog", { name: "Sign up for this shift?" });
  const confirm = prompt.locator("#confirm-action");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Cancel");
  await page.keyboard.press("Escape");
  assert.equal(await prompt.isVisible(), false);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 0);
  assert.equal(await signUp.evaluate(el => el === document.activeElement), true);
  await signUp.click();
  await confirm.click();
  await confirm.dispatchEvent("click");
  await page.keyboard.press("Escape");
  await page.clock.fastForward(250);
  assert.equal(await confirm.textContent(), "Saving your sign-up…");
  await page.evaluate(() => {
    const record = firebaseMock.batches[0].record;
    firebaseMock.push("regs", [record], { pending: [record.id] });
  });
  await page.clock.fastForward(70);
  assert.equal(await page.evaluate(id => !!myReg(currentUser().id, id), eventId), false);
  assert.equal(await signUp.isDisabled(), true);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 1);
  await page.evaluate(() => firebaseMock.batches[0].reject({ code: "unavailable" }));
  await page.waitForFunction(() => document.querySelector("#confirmation-error").textContent.length > 0);
  assert.equal(await confirm.isEnabled(), true);
  await confirm.click();
  await page.evaluate(() => {
    const batch = firebaseMock.batches[1];
    batch.resolve();
    firebaseMock.push("regs", [batch.record]);
  });
  await page.waitForFunction(id => myReg(currentUser().id, id)?.status === "registered", eventId);
  assert.match(await page.locator("#toast").textContent(), /You're signed up/);
});

test("coordinator check-in sends one batch and updates the roster only after confirmation", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "coordinator");
  await page.locator(".rail [data-v=manage]").click();
  await page.locator(".subtabs [data-v=events]").click();
  if (!(await page.locator('[data-act=goCheckin][data-id="902"]').count())) {
    await page.locator("[data-v=past]").click();
  }
  await page.locator('[data-act=goCheckin][data-id="902"]').click();
  await page.evaluate(() =>
    firebaseMock.push(
      "regs",
      [3, 4].map((userId, k) => ({ id: 801 + k, userId, eventId: 902, status: "registered", hours: 0 }))
    )
  );
  await page.clock.runFor(100);
  const bulk = page.getByRole("button", { name: "Check in all" });
  await bulk.click();
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 0);
  await page.getByRole("button", { name: "Confirm attendance" }).click();
  await page.clock.fastForward(250);
  assert.equal(await page.getByRole("button", { name: "Saving attendance…" }).isDisabled(), true);
  assert.ok(await page.locator('[data-act="mark"][data-v="attended"]').first().isDisabled());
  assert.equal(await page.evaluate(() => state.regs.filter(r => r.status === "attended").length), 0);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 1);
  assert.equal(await page.evaluate(() => firebaseMock.batches[0].data.expected), 2);
  await page.evaluate(() => firebaseMock.batches[0].resolve());
  await page.waitForFunction(() => state.regs.filter(r => r.status === "attended").length === 2);
  assert.match(await page.locator("#toast").textContent(), /Marked 2 volunteers present/);
});

test("recurring events share one commit and a failed save keeps the event form intact", async t => {
  const page = await livePage(t, { viewport: { width: 390, height: 850 } });
  await page.evaluate(initialRecords, "coordinator");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.locator(".rail [data-v=manage]").click();
  await page.locator(".subtabs [data-v=events]").click();
  await page.getByRole("button", { name: "New event", exact: true }).click();
  await page.locator("#ef-title").fill("Garden cleanup series");
  await page.locator("#ef-desc").fill("Remove litter and sort recyclables.");
  assert.equal(await page.locator(".event-form-options").count(), 0);
  await page.locator("#ef-repeat").selectOption("2");
  await page.fill("#ef-start", "08:00");
  await page.fill("#ef-end", "20:01");
  await page.getByRole("button", { name: "Continue to location" }).click();
  assert.match(await page.locator("#e-end").textContent(), /12 hours/);
  await page.fill("#ef-end", "20:00");
  await page.getByRole("button", { name: "Continue to location" }).click();
  await page.locator("#ef-loc").fill("110 Main Street");
  await page.clock.fastForward(900);
  assert.equal(await page.locator("#ef-city").inputValue(), "Boston");
  assert.equal(await page.locator("#ef-state").inputValue(), "MA");
  assert.equal(await page.locator("#ef-zip").inputValue(), "02108");
  await page.getByRole("button", { name: "Review event" }).click();
  assert.match(await page.locator("#event-draft-summary").textContent(), /3 weekly shifts/);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 0);
  const publish = page.getByRole("button", { name: "Publish event" });
  await publish.click();
  await page.clock.fastForward(250);
  assert.equal(await page.getByRole("button", { name: "Creating event…" }).isDisabled(), true);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 1);
  assert.equal(await page.evaluate(() => firebaseMock.batches[0].data.repeat + 1), 3);
  assert.equal(
    await page.evaluate(() => firebaseMock.batches[0].data.event.addressProof),
    "fixture.signature"
  );
  assert.equal(await page.evaluate(() => state.events.some(e => e.title === "Garden cleanup series")), false);
  await page.evaluate(() => firebaseMock.batches[0].reject({ code: "permission-denied" }));
  assert.match(await page.locator("#ef-err").textContent(), /Couldn't save the event/);
  assert.equal(await page.locator("#ef-title").inputValue(), "Garden cleanup series");
  assert.equal(await publish.isEnabled(), true);
  await publish.click();
  await page.evaluate(() => firebaseMock.batches[1].resolve());
  await page.waitForFunction(
    () => state.events.filter(e => e.title === "Garden cleanup series").length === 3
  );
  assert.equal(await page.locator("#eventForm").count(), 0);
  assert.match(await page.locator("#toast").textContent(), /was created for 3 weeks/);
});

test("an unverified account only sees its verification screen", async t => {
  const page = await livePage(t, { viewport: { width: 375, height: 812 } });
  await page.evaluate(() => {
    firebaseMock.user("pending-volunteer", false);
    firebaseMock.doc("users/pending-volunteer", {
      id: "pending-volunteer",
      name: "Real Volunteer",
      email: "person@example.org",
    });
  });
  const heading = page.getByRole("heading", { name: "Verify your email", level: 1 });
  await heading.waitFor();
  assert.equal(
    await heading.evaluate(
      el => document.activeElement === el && getComputedStyle(el).outlineStyle === "none"
    ),
    true
  );
  await page.keyboard.press("Tab");
  await page.waitForFunction(() => {
    const send = document.querySelector('[data-act="resendVerification"]');
    return send && document.activeElement === send && getComputedStyle(send).outlineStyle === "solid";
  });
  assert.equal(await page.evaluate(() => firebaseMock.singleReads), 1);
  assert.equal(await page.getByRole("navigation", { name: "Main", exact: true }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.evaluate(() => {
    location.hash = "find";
  });
  await page.getByRole("heading", { name: "Verify your email", level: 1 }).waitFor();
  assert.deepEqual(
    await page.evaluate(() => [
      DB.live,
      state.events.length,
      state.users.length,
      firebaseMock.batches.length,
    ]),
    [false, 0, 0, 0]
  );
  await page.getByRole("button", { name: "Check verification" }).click();
  assert.match(await page.locator("#toast").textContent(), /still unverified/);
  await page.evaluate(() => {
    firebaseMock.emailVerified = true;
  });
  await page.getByRole("button", { name: "Check verification" }).click();
  await page.waitForFunction(() => Cloud.loadPhase === "profile" && !Cloud.verificationUser);
});

test("text remains literal in the event list and exported spreadsheet fields", async t => {
  const page = await helper.page(t);
  await helper.signIn(page, 2);
  const results = await page.evaluate(() => {
    const title = "Service <strong>Workshop</strong>";
    const node = document.createElement("div");
    const event = { ...state.events[0], title };
    node.innerHTML = shiftRow(event);
    return {
      title: node.querySelector("h3").textContent,
      markup: node.querySelector("h3 strong") !== null,
      csv: toCSV([["+Community Centre", "Line one\rLine two", -12, "O’Connor"]]),
    };
  });
  assert.equal(results.title, "Service <strong>Workshop</strong>");
  assert.equal(results.markup, false);
  assert.equal(results.csv, `"'+Community Centre","Line one\rLine two",-12,O’Connor`);
});

test("sign-in keeps a single static form across reloads", async t => {
  const page = await livePage(t, { viewport: { width: 1280, height: 850 } });
  await page.evaluate(() => firebaseMock.signedOut());
  await page.locator('.public-header a[href="#login"]').click();
  await page.locator("#li-email").waitFor();
  assert.equal(await page.locator("main img,main video,main canvas").count(), 0);
  await page.reload();
  await page.locator("#li-pass").waitFor();
  assert.equal(await page.locator("main img,main video").count(), 0);
});

test("a refused profile save keeps the draft and confirms only a successful retry", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "volunteer");
  await page.locator('a[data-v="profile"]:visible').click();
  const name = page.locator("#p-name"),
    submit = page.getByRole("button", { name: "Save profile" });
  await name.fill("River Morgan");
  await submit.click();
  await page.locator('#profileForm button[type="submit"]').dispatchEvent("click");
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 1);
  assert.notEqual(await page.evaluate(() => currentUser().name), "River Morgan");
  await page.evaluate(() => firebaseMock.batches[0].reject({ code: "permission-denied" }));
  await page
    .locator("#profileForm .formerr")
    .getByText(/permission/i)
    .waitFor();
  assert.equal(await name.inputValue(), "River Morgan");
  assert.doesNotMatch(await page.locator("#toast").textContent(), /Profile saved/);
  await submit.click();
  await page.evaluate(() => firebaseMock.batches[1].resolve());
  await page.waitForFunction(() => currentUser().name === "River Morgan");
  assert.match(await page.locator("#toast").textContent(), /Profile saved/);
});

test("slow guest links identify the action and retry only on request across narrow screens", async t => {
  const page = await livePage(t, { viewport: { width: 320, height: 740 }, reducedMotion: "reduce" });
  await page.evaluate(() => {
    firebaseMock.signedOut();
    ui.authMode = "join";
    ui.invite = { type: "event", code: "a".repeat(48) };
    window.requests = 0;
    Cloud.workspace = () => {
      window.requests++;
      return new Promise((resolve, reject) => {
        window.failRead = reject;
      });
    };
    loadGuestEvent();
  });
  await page.clock.fastForward(350);
  const label = page.locator("main .load-inline");
  assert.match(await label.textContent(), /Checking this event link/);
  assert.equal(await label.evaluate(el => getComputedStyle(el, "::before").animationName), "none");
  await page.clock.fastForward(8100);
  assert.match(await label.textContent(), /Still checking this event link/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.evaluate(() =>
    window.failRead({ workspaceMessage: "Couldn’t reach Altruit.", retryable: true })
  );
  await page.getByRole("button", { name: "Try again" }).click();
  assert.equal(await page.evaluate(() => window.requests), 2);
});

test("production requests include App Check, preserve guest privacy and never retry an uncertain write", async t => {
  const page = await livePage(t);
  const result = await page.evaluate(async () => {
    window.FIREBASE_APP_CHECK_SITE_KEY = "fixture";
    Cloud.appCheckReady = Promise.resolve(true);
    firebase.appCheck = () => ({ getToken: async () => ({ token: "app-token" }) });
    Cloud.auth.currentUser = { uid: "student", getIdToken: async () => "identity-token" };
    const calls = [];
    window.fetch = async (_, options) => {
      calls.push(options.headers);
      if (calls.length === 3) throw new Error("network offline");
      return { ok: true, status: 200, json: async () => ({}) };
    };
    await Cloud.post("/fixture", {}, { publicAccess: true, read: true });
    await Cloud.post("/fixture", {}, { read: true });
    const failure = await Cloud.post("/fixture", {}).catch(error => error.workspaceMessage);
    return { calls, failure };
  });
  assert.equal(result.calls.length, 3);
  assert.equal(result.calls[0]["X-Firebase-AppCheck"], "app-token");
  assert.equal(result.calls[0].Authorization, undefined);
  assert.equal(result.calls[1].Authorization, "Bearer identity-token");
  assert.match(result.failure, /couldn’t confirm/i);
});

test("a late token cannot dispatch a timed out write, and a missing site key prevents orphan signups", async t => {
  const page = await livePage(t);
  await page.evaluate(async () => {
    window.FIREBASE_CONFIG.projectId = "demo-volunteerhub";
    window.created = 0;
    Cloud.auth.createUserWithEmailAndPassword = async () => {
      window.created++;
    };
    await Cloud.signup({ email: "fixture@example.org" }, "Fixture1").catch(
      e => (window.setup = e.workspaceMessage)
    );
    window.FIREBASE_APP_CHECK_SITE_KEY = "fixture";
    window.writes = 0;
    window.fetch = async () => {
      window.writes++;
    };
    Cloud.auth.currentUser = {
      uid: "student",
      getIdToken: () => new Promise(resolve => (window.releaseToken = resolve)),
    };
    window.result = Cloud.post("/fixture", {}).catch(e => e.workspaceMessage);
  });
  assert.equal(await page.evaluate(() => window.created), 0);
  assert.match(await page.evaluate(() => window.setup), /demo/);
  await page.clock.fastForward(36000);
  assert.match(await page.evaluate(() => window.result), /connection/);
  await page.evaluate(() => {
    firebase.appCheck = () => ({ getToken: async () => ({ token: "fixture" }) });
    window.releaseToken("late");
  });
  assert.equal(await page.evaluate(() => window.writes), 0);
});

test("a phone shows the demo before activation and preserves validation on a slow settings response", async t => {
  const page = await livePage(t, { viewport: { width: 360, height: 790 } });
  await page.evaluate(() => {
    firebaseMock.signedOut();
    window.FIREBASE_CONFIG.projectId = "demo-volunteerhub";
  });
  await page.locator('.landing-actions a[href="#signup"]').click();
  await page.getByText(/New accounts will open/).waitFor();
  assert.equal(await page.locator("#su-pass").count(), 0);
  assert.equal(await page.getByRole("link", { name: "Open demo" }).count(), 1);
  await page.evaluate(() => {
    window.FIREBASE_APP_CHECK_SITE_KEY = "fixture";
    render();
  });
  await page.locator("#su-name").fill("Alex Hill");
  await page.locator("#su-email").fill("alex@example.org");
  await page.locator("#su-pass").fill("short");
  await page.locator("#su-pass2").fill("short");
  await page.locator('#signupForm [type="submit"]').click();
  await page.evaluate(() => firebaseMock.doc("settings/org", null));
  await page.clock.runFor(250);
  assert.match(await page.locator("#e-password").textContent(), /8/);
  assert.equal(await page.locator("#su-pass").getAttribute("aria-invalid"), "true");
  assert.equal(await page.locator("#su-name").inputValue(), "Alex Hill");
});

test("club setup keeps its review on a failed live write and closes after a successful retry", async t => {
  const p = await livePage(t, { viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(6000);
  await p.evaluate(initialRecords, "volunteer");
  await p.evaluate(() => handlers.nav("manage"));
  await p.locator('[data-act="newClub"]').click();
  const dialog = p.getByRole("dialog", { name: "Create a club" });
  const submit = dialog.locator('[type="submit"]');
  await submit.click();
  await dialog.locator("#cl-name").fill("Garden Service");
  await p.locator("#cl-goal-toggle").check();
  await p.fill("#cl-hours", "8");
  await p.fill("#cl-label", "Spring");
  await p.fill("#cl-start", "2027-01-05");
  await p.fill("#cl-end", "2027-05-25");
  await dialog.locator("#cl-contact").fill("garden@example.org");
  await dialog.locator("#cl-about").fill("School volunteers help tend the community garden.");
  await submit.click();
  await submit.click();
  await p.keyboard.press("Escape");
  await p.clock.fastForward(300);
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await submit.isDisabled(), true);
  assert.deepEqual(await p.evaluate(() => firebaseMock.batches.map(b => b.action)), ["createClub"]);
  assert.deepEqual(await p.evaluate(() => firebaseMock.batches[0].data.req), {
    hours: 8,
    label: "Spring",
    start: "2027-01-05",
    end: "2027-05-25",
  });
  await p.evaluate(() => firebaseMock.batches[0].reject({ code: "unavailable" }));
  await p.waitForFunction(() => document.getElementById("club-setup-error").textContent.length > 0);
  assert.match(await dialog.textContent(), /Garden Service/);
  await submit.click();
  await p.evaluate(() => firebaseMock.batches[1].resolve());
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await p.evaluate(() => ui.clubDraft), null);
  assert.equal(
    await p.evaluate(() => firebaseMock.batches[0].data.id === firebaseMock.batches[1].data.id),
    true
  );
  assert.equal(await p.evaluate(() => document.getElementById("app").inert), false);
});

test("an open club avoids private feeds and waits for event confirmation before reading its roster", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "volunteer");
  const result = await page.evaluate(() => {
    Cloud.workspaceURL = () => "/fixture-workspace";
    Cloud.workspace = async () => [];
    const club = {
      id: 501,
      short: "OG",
      name: "Open Garden",
      visibility: "public",
      createdBy: currentUser().id,
      req: null,
    };
    const manager = {
      clubId: club.id,
      role: "owner",
      userId: currentUser().id,
      id: club.id + "_" + currentUser().id,
    };
    firebaseMock.push("clubs", [club]);
    firebaseMock.push("memberships", [manager]);
    const shift = {
      ...state.events[0],
      id: 4101,
      clubId: club.id,
      postedBy: currentUser().id,
      title: "Plant trees",
    };
    ui.view = "events";
    firebaseMock.push("events", [shift], { pending: [shift.id] });
    const premature = Cloud.rosters.has(shift.id);
    firebaseMock.push("events", [shift]);
    const confirmed = Cloud.rosters.has(shift.id);
    firebaseMock.push("events", [{ ...shift, title: "Pending title" }], { pending: [shift.id] });
    return {
      premature,
      confirmed,
      title: eventById(shift.id)?.title,
      privateFeeds: [...Sync.feeds.keys()].filter(k => /^(clubHours|clubCodes):501$/.test(k)),
    };
  });
  assert.deepEqual(result, { premature: false, confirmed: true, title: "Plant trees", privateFeeds: [] });
});

test("a private club code read can fail and retry without leaving Admin", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "volunteer");
  await page.evaluate(() => {
    const owner = currentUser().id;
    const club = {
      id: 501,
      short: "RG",
      name: "River Garden",
      visibility: "private",
      createdBy: owner,
      req: null,
    };
    firebaseMock.push("clubs", [club]);
    firebaseMock.push("memberships", [
      { id: club.id + "_" + owner, clubId: club.id, userId: owner, role: "owner" },
    ]);
    handlers.nav("manage");
  });
  const card = page.locator(".admin-club").filter({ hasText: "River Garden" });
  await page.clock.fastForward(500);
  await card.getByText("Loading join code…").waitFor();
  await page.evaluate(() => firebaseMock.fail("clubSecrets/501", "unavailable"));
  await page.clock.fastForward(300);
  await card.getByText("Join code unavailable.").waitFor();
  await card.getByRole("button", { name: "Try again" }).click();
  assert.equal(await page.evaluate(() => firebaseMock.listens("clubSecrets/501")), 2);
  await page.evaluate(() => firebaseMock.doc("clubSecrets/501", { code: "RIVER5" }));
  await page.clock.fastForward(300);
  await card.getByText("RIVER5", { exact: true }).waitFor();
});

test("one slow roster keeps the Events list usable and retries only that roster", async t => {
  const page = await livePage(t, { viewport: { width: 375, height: 810 }, reducedMotion: "no-preference" });
  await page.evaluate(initialRecords, "coordinator");
  await page.evaluate(() => {
    window.rosterReads = { 901: 0, 902: 0 };
    for (const id of [901, 902])
      Sync.watch(
        "rosters:" + id,
        {
          onSnapshot(_, next, error) {
            rosterReads[id]++;
            window["receiveRoster" + id] = next;
            window["failRoster" + id] = error;
            return () => {};
          },
        },
        () => {},
        () => {}
      );
    handlers.nav("events");
    handlers.goCheckin(null, "901");
    window.flashedSkeleton = !!document.querySelector("#modal .load-skeleton");
  });
  const upcoming = page.locator('.admin-events [data-act="goCheckin"][data-id="901"]');
  assert.equal(await page.evaluate(() => flashedSkeleton), false);
  await page.clock.fastForward(300);
  const skeleton = page.locator("#modal .load-skeleton-roster span").first();
  assert.equal(await skeleton.evaluate(el => getComputedStyle(el).animationName), "load-pulse");
  assert.equal(await page.getByText("Nobody has signed up yet.").count(), 0);
  await page.evaluate(() => window.failRoster901({ code: "unavailable" }));
  await page.clock.fastForward(300);
  await page.locator("#modal").getByRole("button", { name: "Try again" }).click();
  assert.deepEqual(await page.evaluate(() => rosterReads), { 901: 2, 902: 1 });
  await page.evaluate(() => window.receiveRoster901({ metadata: { fromCache: false }, docs: [] }));
  await page.clock.fastForward(350);
  await page.getByText("Nobody has signed up yet.").waitFor();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await upcoming.waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test("manual attendance hours show pending feedback and revert a refused edit", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "coordinator");
  await page.evaluate(() => {
    state.regs.find(r => r.id === 801).status = "attended";
    state.regs.find(r => r.id === 801).hours = 2;
    handlers.nav("events");
    ui.ev.tab = eventHasEnded(eventById(902)) ? "past" : "upcoming";
    render();
  });
  await page.locator('[data-act=goCheckin][data-id="902"]').click();
  const hours = page.locator('[data-hours="801"]');
  await hours.fill("3.5");
  await hours.press("Tab");
  await page.clock.fastForward(300);
  assert.match(await page.locator("#modal [data-progress-for]").textContent(), /Saving attendance hours/);
  assert.equal(await hours.evaluate(input => input.readOnly), true);
  assert.equal(await page.evaluate(() => state.regs.find(r => r.id === 801).hours), 2);
  await page.evaluate(() => firebaseMock.batches[0].reject({ code: "permission-denied" }));
  await page.waitForFunction(() => document.querySelector('[data-hours="801"]').value === "2");
  assert.match(await page.locator("#toast").textContent(), /Couldn’t save attendance hours/);
  await hours.fill("3.5");
  await hours.press("Tab");
  await page.evaluate(() => firebaseMock.batches[1].resolve());
  await page.waitForFunction(() => state.regs.find(r => r.id === 801).hours === 3.5);
  assert.match(await page.locator("#toast").textContent(), /Hours updated/);
});

test("preparing a QR link disables repeat requests and does not open a dialog on a different page", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "coordinator");
  await page.evaluate(() => {
    window.qrRequests = 0;
    Cloud.workspace = () => {
      qrRequests++;
      return new Promise(resolve => (window.receiveQR = resolve));
    };
    handlers.nav("events");
  });
  const button = page.locator('[data-act="shareEvent"][data-id="901"]');
  await button.click();
  await page.clock.fastForward(300);
  assert.equal(await button.textContent(), "Preparing QR code…");
  assert.equal(await button.isDisabled(), true);
  assert.equal(await page.evaluate(() => qrRequests), 1);
  await page.locator('.rail [data-v="dashboard"]').click();
  await page.evaluate(() => receiveQR({ code: "a".repeat(48) }));
  assert.equal(await page.locator("#modal .qr-code").count(), 0);
});

test("large rosters require a complete live page before export and discard stale pages", async t => {
  const page = await livePage(t, { viewport: { width: 390, height: 844 } });
  await page.evaluate(initialRecords, "coordinator");
  await page.evaluate(() => {
    window.paged = { listeners: [], stopped: [] };
    const ref = after => ({
      startAfter(doc) {
        return ref(doc.id);
      },
      limit(size) {
        return {
          onSnapshot(_, send) {
            paged.listeners.push({ after, size, send });
            return () => paged.stopped.push(after);
          },
        };
      },
    });
    const row = i => ({
      id: String(i),
      data: () => ({
        id: "r" + i,
        eventId: 901,
        userId: "u" + i,
        participantName: "Student " + i,
        status: "registered",
        hours: 0,
      }),
    });
    paged.emit = (page, ids) =>
      paged.listeners[page].send({ docs: ids.map(row), metadata: { fromCache: false } });
    paged.first = Array.from({ length: 100 }, (_, i) => i + 1);
    Sync.watch(
      "rosters:901",
      ref(null),
      snap => {
        Cloud.rosters.set(
          901,
          snap.docs.map(d => d.data())
        );
        Cloud.apply();
      },
      () => {}
    );
    paged.emit(0, paged.first);
    handlers.goCheckin(null, "901");
  });
  const dialog = page.getByRole("dialog");
  assert.equal(await dialog.locator("[data-act=csvDownload]").count(), 0);
  await dialog.getByRole("button", { name: "Load more event rosters" }).click();
  assert.deepEqual(await page.evaluate(() => paged.listeners.map(({ after, size }) => [after, size])), [
    [null, 100],
    ["100", 100],
  ]);
  await page.evaluate(() => paged.emit(1, [101]));
  await page.clock.fastForward(250);
  await dialog.locator("[data-act=csvDownload]").waitFor();
  assert.ok(await page.evaluate(() => ui.csv.build().includes("Student 101")));
  await page.evaluate(() => paged.emit(1, [102]));
  await page.clock.fastForward(250);
  assert.ok(
    await page.evaluate(
      () => ui.csv.build().includes("Student 102") && !ui.csv.build().includes("Student 101")
    )
  );
  await page.evaluate(() => {
    paged.emit(0, [0, ...paged.first.slice(0, 99)]);
    paged.emit(1, [103]);
  });
  await page.clock.fastForward(250);
  assert.deepEqual(await page.evaluate(() => [paged.stopped, ui.csv]), [["100"], null]);
  assert.equal(await dialog.getByText("Student 103").count(), 0);
  await dialog.getByRole("button", { name: "Load more event rosters" }).waitFor();
});

test("a verified directory entry can display event details without a private profile", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "volunteer");
  const details = await page.evaluate(() => {
    const e = eventById(901);
    firebaseMock.push("organizers", [
      { id: e.postedBy, name: "River Park", org: "Library", verified: true, organizer: true },
    ]);
    return trustBox(e);
  });
  assert.match(details, /Verified organizer/);
  assert.doesNotMatch(details, /undefined|Invalid Date/);
});

test("signup uses the committed profile and does not race it with an empty Firestore read", async t => {
  const page = await livePage(t);
  const result = await page.evaluate(async () => {
    firebaseMock.signedOut();
    const actions = [];
    Cloud.auth.createUserWithEmailAndPassword = async () => {
      firebaseMock.user("new-member", false);
      return { user: Cloud.auth.currentUser };
    };
    Cloud.workspace = async (action, data) => {
      actions.push(action);
      return action === "ready" ? { version: 1 } : { ...data, id: "new-member", email: "person@example.org" };
    };
    await Cloud.signup(
      {
        email: "person@example.org",
        name: "Jordan River",
        ageConfirmed: true,
        skills: [],
        availability: [],
        phone: "",
      },
      "Example8"
    );
    return {
      actions,
      reads: firebaseMock.singleReads,
      name: Cloud.pendingProfile.name,
      creating: Cloud.creatingProfile,
    };
  });
  assert.deepEqual(result, {
    actions: ["ready", "createProfile"],
    reads: 0,
    name: "Jordan River",
    creating: false,
  });
});

test("hosted startup applies valid Firestore transport settings and fails closed on App Check denial", async t => {
  const page = await livePage(t);
  const settings = await page.evaluate(() => firebaseMock.settings);
  assert.equal(settings.experimentalForceLongPolling, true);
  const firebase = require("firebase/compat/app");
  require("firebase/compat/firestore");
  const app = firebase.initializeApp({ projectId: "demo-volunteerhub" }, "transport-check");
  try {
    app.firestore().settings(settings);
  } finally {
    await app.delete();
  }
  const result = await page.evaluate(async () => {
    window.FIREBASE_APP_CHECK_SITE_KEY = "fixture";
    firebase.appCheck = () => ({
      getToken: async () => {
        throw { code: "appCheck/throttled" };
      },
    });
    let sent = false;
    window.fetch = () => {
      sent = true;
    };
    const message = await Cloud.workspace("ready", {}, { publicAccess: true }).catch(
      error => error.workspaceMessage
    );
    return { message, sent };
  });
  assert.equal(result.sent, false);
  assert.match(result.message, /verify this browser/);
});

test("email code is paste-friendly, verifies through Firebase and keeps the link fallback", async t => {
  const page = await livePage(t, { viewport: { width: 320, height: 740 } });
  await page.evaluate(() => {
    window.ALTRUIT_EMAIL_CODES = true;
    firebaseMock.user("code-volunteer", false);
    firebaseMock.calls = [];
    Cloud.workspace = async (action, data) => {
      firebaseMock.calls.push([action, data]);
      if (action === "verificationStatus") return { sent: true };
      if (action === "verifyEmailCode") return { actionCode: "fixture-oob" };
      return {};
    };
    Cloud.auth.applyActionCode = async code => {
      firebaseMock.applied = code;
      firebaseMock.emailVerified = true;
    };
    firebaseMock.doc("users/code-volunteer", {
      id: "code-volunteer",
      name: "Real Volunteer",
      email: "person@example.org",
    });
  });
  const code = page.getByLabel("Verification code", { exact: true });
  await code.waitFor();
  assert.equal(await code.getAttribute("autocomplete"), "one-time-code");
  assert.equal(await code.getAttribute("inputmode"), "numeric");
  assert.ok(await page.getByRole("button", { name: "Use a verification link", exact: true }).isVisible());
  const verify = page.getByRole("button", { name: "Verify email", exact: true });
  await verify.click();
  await page.getByText("Enter the six-digit code.", { exact: true }).waitFor();
  await code.fill("003456");
  await verify.click();
  await page.waitForFunction(() => Cloud.loadPhase === "profile" && !Cloud.verificationUser);
  assert.deepEqual(await page.evaluate(() => [firebaseMock.calls.at(-1), firebaseMock.applied]), [
    ["verifyEmailCode", { code: "003456" }],
    "fixture-oob",
  ]);
});

test("live personal records retain event and outside service without the old club or roster", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "volunteer");
  await page.evaluate(() => {
    const userId = currentUser().id,
      serviceContact = "published@example.org";
    firebaseMock.push("regs", [
      {
        id: "old-registration",
        userId,
        status: "attended",
        hours: 2,
        serviceEvent: {
          title: "Library books",
          date: "2024-03-02",
          start: "08:00",
          end: "10:00",
          location: "Library",
          category: "Tutoring",
          serviceContact,
        },
      },
    ]);
    firebaseMock.push("hourLogs", [
      { id: 901, userId, date: "2024-01-20", place: "Garden", status: "approved", hours: 3, serviceContact },
    ]);
    handlers.nav("hours");
  });
  await page.clock.runFor(100);
  await page.locator("#hours-record").getByText("Library books").waitFor();
  assert.match(await page.locator("#hours-record").textContent(), /Garden/);
  assert.equal(await page.locator('#hours-record a[href="mailto:published@example.org"]').count(), 2);
  assert.equal(await page.evaluate(() => userStats(currentUser().id).hours), 5);
  assert.equal(await page.evaluate(() => state.events.some(e => e.title === "Library books")), false);
});

test("a live individual check-in followed by one remaining volunteer still uses the versioned bulk endpoint", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "coordinator");
  await page.evaluate(() => {
    handlers.nav("events");
    handlers.goCheckin(null, 902);
    firebaseMock.push(
      "regs",
      ["a", "b"].map(userId => ({
        id: "902_" + userId,
        userId,
        eventId: 902,
        status: "registered",
        hours: 0,
      }))
    );
  });
  await page.clock.runFor(120);
  await page.locator('[data-act=mark][data-v=attended][data-id="902_a"]').click();
  const first = await page.evaluate(() => firebaseMock.batches[0]);
  assert.equal(first.action, "attendance");
  assert.equal(first.data.fromStatus, "registered");
  assert.equal(first.data.userId, "a");
  await page.evaluate(() => {
    firebaseMock.batches[0].resolve();
    firebaseMock.push(
      "events",
      state.events.map(e => (e.id === 902 ? { ...e, version: 2 } : e))
    );
  });
  await page.clock.runFor(100);
  await page.locator("[data-act=allPresent]").click();
  await page.locator("#confirm-action").click();
  const last = await page.evaluate(() => firebaseMock.batches[1]);
  assert.equal(last.action, "checkInAll");
  assert.equal(last.data.expected, 1);
  assert.equal(last.data.rosterVersion, "2");
  await page.evaluate(() => firebaseMock.batches[1].resolve());
  await page.clock.runFor(100);
  assert.equal(await page.locator("[data-act=allPresent]").count(), 0);
});
