"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fromFunctions = require("node:module").createRequire(require.resolve("../package.json"));
const { initializeApp, deleteApp } = fromFunctions("firebase-admin/app");
const { getAuth } = fromFunctions("firebase-admin/auth");
const { getFirestore } = fromFunctions("firebase-admin/firestore");

const projectId = "demo-volunteerhub";
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8875";
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= "127.0.0.1:9099";
if (
  ![process.env.FIRESTORE_EMULATOR_HOST, process.env.FIREBASE_AUTH_EMULATOR_HOST].every(host =>
    /^(127\.0\.0\.1|localhost):\d+$/.test(host)
  )
) {
  throw new Error("Workspace tests require local emulators.");
}
const app = initializeApp({ projectId });
const db = getFirestore(app),
  auth = getAuth(app),
  prefix = `ws${Date.now()}`;
const endpoint = "http://127.0.0.1:5001/api";
const id = Date.now() * 100;
const date = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
const event = (eventId, postedBy, clubId = null, slots = 1) => ({
  id: eventId,
  postedBy,
  clubId,
  slots,
  title: "Food pantry service",
  date,
  start: "09:00",
  end: "11:00",
  location: "Town hall",
  desc: "Pack food boxes.",
});
const actor = {};
async function call(action, data = {}, name) {
  const headers = { "Content-Type": "application/json" };
  if (name) headers.Authorization = "Bearer " + actor[name].token;
  const res = await fetch(endpoint + "/" + action, { method: "POST", headers, body: JSON.stringify(data) });
  return { status: res.status, body: await res.json() };
}
async function ok(action, data, name) {
  const result = await call(action, data, name);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
}
test.before(async () => {
  for (const name of ["host", "student", "classmate", "other", "retiring"]) {
    const uid = prefix + name,
      email = uid + "@example.org",
      password = "password-for-test-only";
    await auth.createUser({ uid, email, password, emailVerified: true });
    await db.doc("users/" + uid).set({
      id: uid,
      name,
      email,
      phone: "",
      skills: [],
      availability: [],
      verified: name === "host",
      organizer: name === "host",
    });
    const res = await fetch(
      "http://" +
        process.env.FIREBASE_AUTH_EMULATOR_HOST +
        "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      }
    );
    assert.equal(res.status, 200);
    actor[name] = { uid, email, token: (await res.json()).idToken };
  }
});
test.after(() => deleteApp(app));

// Independent test cases may advance the fixed window without sleeping 60 seconds.
async function nextWindow() {
  const counters = await db.collection("requestLimits").limit(300).get();
  const batch = db.batch();
  counters.docs.forEach(row => batch.update(row.ref, { minute: 0 }));
  await batch.commit();
}
test.beforeEach(nextWindow);
test("email code is redeemed by Firebase and unlocks a verified account", async () => {
  const uid = prefix + "verify",
    email = uid + "@example.org";
  await auth.createUser({ uid, email, emailVerified: false });
  let delivered;
  const check = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const { emailVerification } = require("../functions/email-verification");
  const verification = emailVerification({
    db,
    secret: "emulator-fixture",
    check,
    auth: () => auth,
    isEnabled: () => true,
    send: async (recipient, code) => {
      assert.equal(recipient, email);
      delivered = code;
    },
  });
  const account = { id: uid, verifiedEmail: email };
  assert.deepEqual(await verification.verificationStatus({}, account), { sent: false });
  assert.deepEqual(await verification.sendVerificationCode({}, account), { sent: true });
  assert.deepEqual(await verification.verificationStatus({}, account), { sent: true });
  const { actionCode } = await verification.verifyEmailCode({ code: delivered }, account);
  assert.ok(actionCode);
  assert.equal((await auth.getUser(uid)).emailVerified, false);
  const applied = await fetch(
    "http://" +
      process.env.FIREBASE_AUTH_EMULATOR_HOST +
      "/identitytoolkit.googleapis.com/v1/accounts:update?key=test",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ oobCode: actionCode }),
    }
  );
  assert.equal(applied.status, 200);
  assert.equal((await auth.getUser(uid)).emailVerified, true);
});

test("club creation limits bursts, serializes the five-club quota and releases deleted slots", async () => {
  const requests = Array.from({ length: 6 }, (_, n) => ({
    id: id + n,
    short: "WS",
    name: "Service Club " + n,
    contact: "office@example.org",
    about: "Students who help their community every week.",
    visibility: "private",
  }));
  const result = [];
  for (let i = 0; i < 6; i += 2) {
    await nextWindow();
    result.push(
      ...(await Promise.all(requests.slice(i, i + 2).map(input => call("createClub", input, "student"))))
    );
    if (i === 0) assert.equal((await call("createClub", requests[2], "student")).status, 429);
  }
  assert.deepEqual(result.map(r => r.status).sort(), [200, 200, 200, 200, 200, 409]);
  assert.equal((await db.collection("memberships").where("userId", "==", actor.student.uid).get()).size, 5);
  await nextWindow();
  const accepted = result.findIndex(r => r.status === 200),
    rejected = result.findIndex(r => r.status === 409);
  assert.equal((await db.doc("clubs/" + requests[accepted].id).get()).get("contact"), "office@example.org");
  const removal = { clubId: requests[accepted].id, name: requests[accepted].name, confirm: true };
  await ok("archiveClub", removal, "student");
  assert.equal((await db.doc("clubs/" + removal.clubId).get()).exists, false);
  await ok("archiveClub", removal, "student");
  await ok("createClub", requests[rejected], "student");
  assert.equal(
    (await call("archiveClub", { clubId: removal.clubId, archived: false }, "student")).status,
    400
  );
  assert.equal((await call("createClub", requests[accepted], "student")).status, 409);
});

test("private event links are scoped, contact-only and revocable", async () => {
  const clubId = id + 11,
    eventId = id + 12;
  await ok(
    "createClub",
    {
      id: clubId,
      short: "QR",
      name: "Food team",
      contact: "pantry@example.org",
      about: "Students volunteer at the local pantry.",
      visibility: "private",
    },
    "host"
  );
  await db.doc("events/" + eventId).set(event(eventId, actor.host.uid, clubId));
  assert.equal((await call("register", { eventId }, "other")).status, 403);
  const { code } = await ok("createLink", { eventId }, "host");
  assert.equal((await ok("eventPreview", { code })).event.id, undefined);
  const input = {
    code,
    ageConfirmed: true,
    name: "Guest Reader",
    email: "guest@example.org",
    comments: "Arriving by bus.",
  };
  assert.equal((await call("register", { ...input, email: "wrong" })).status, 400);
  assert.equal((await call("register", { ...input, ageConfirmed: false })).status, 400);
  assert.equal((await call("register", { eventId, name: input.name, email: input.email })).status, 400);
  assert.equal((await ok("register", input)).status, "registered");
  assert.equal((await ok("register", input)).status, "registered");
  const records = await db.collection("regs").where("eventId", "==", eventId).get();
  assert.equal(records.size, 1);
  assert.equal(records.docs[0].get("comments"), "Arriving by bus.");
  assert.equal(records.docs[0].get("guestEmail"), input.email);
  assert.equal(records.docs[0].get("waiverAt"), undefined);
  assert.equal((await db.collection("memberships").where("clubId", "==", clubId).get()).size, 1);
  await ok("revokeLink", { code }, "host");
  assert.equal((await call("eventPreview", { code })).status, 404);
});

test("two simultaneous sign-ups reserve one seat, and cancellation promotes the waitlist", async () => {
  const eventId = id + 21;
  await db.doc("events/" + eventId).set(event(eventId, actor.host.uid));
  const names = ["student", "classmate"];
  const results = await Promise.all(
    names.map(name => ok("register", { eventId, comments: "Need parking information" }, name))
  );
  const reserved = results.findIndex(r => r.status === "registered");
  assert.notEqual(reserved, -1);
  const first = names[reserved],
    second = names[1 - reserved];
  assert.deepEqual(results[1 - reserved], { status: "waitlist", position: 1 });
  assert.deepEqual(await ok("positions", { eventIds: [eventId] }, "other"), {});
  assert.deepEqual(await ok("positions", { eventIds: [eventId] }, second), { [eventId]: 1 });
  assert.deepEqual(await ok("myEvents", { eventIds: [eventId] }, "other"), []);
  assert.equal((await ok("myEvents", { eventIds: [eventId] }, second))[0].id, eventId);
  await ok("cancel", { eventId }, first);
  assert.equal((await db.doc("regs/" + eventId + "_" + actor[second].uid).get()).get("status"), "registered");
  assert.equal((await db.doc("events/" + eventId).get()).get("registeredCount"), 1);
  assert.equal((await db.doc("notices/spot-" + eventId + "_" + actor[second].uid).get()).exists, true);
});

test("officer access by email and club announcements respect club ownership", async () => {
  const clubId = id + 31;
  await ok(
    "createClub",
    {
      id: clubId,
      short: "DM",
      name: "Service club",
      contact: "service@example.org",
      about: "A school club for organizing local service.",
      visibility: "private",
    },
    "host"
  );
  assert.equal((await call("createLink", { clubId }, "host")).status, 400);
  const missing = await call("addOfficer", { clubId, address: "no-account@example.org" }, "host");
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /isn’t associated with a Altruit account/);
  assert.equal((await call("addOfficer", { clubId, address: actor.other.email }, "classmate")).status, 403);
  assert.equal((await call("addOfficer", { clubId, address: actor.host.email }, "host")).status, 409);
  await ok("addOfficer", { clubId, address: actor.student.email }, "host");
  await ok("addOfficer", { clubId, address: actor.student.email }, "host");
  assert.equal(
    (await db.doc("memberships/" + clubId + "_" + actor.student.uid).get()).get("role"),
    "officer"
  );
  const send = {
    kind: "club",
    scopeId: clubId,
    to: actor.other.uid,
    body: "Roster due Friday.",
    requestId: crypto.randomUUID(),
  };
  assert.equal((await call("discussionSend", send, "student")).status, 404);
  const update = { clubId, body: "Meet by the front desk.", requestId: crypto.randomUUID() };
  const posted = await ok("postClubAnnouncement", update, "host");
  assert.deepEqual(await ok("postClubAnnouncement", update, "host"), posted);
  assert.equal((await call("postClubAnnouncement", update, "other")).status, 403);
  assert.deepEqual(
    (await ok("clubAnnouncementList", {}, "student")).items.map(entry => entry.body),
    [update.body]
  );
  assert.deepEqual((await ok("clubAnnouncementList", {}, "other")).items, []);
  const eventId = id + 32;
  await db.doc("events/" + eventId).set(event(eventId, actor.host.uid, clubId, 5));
  await db
    .collection("regs")
    .doc(eventId + "_" + actor.classmate.uid)
    .set({ eventId, userId: actor.classmate.uid, status: "waitlist" });
  await db
    .collection("regs")
    .doc(eventId + "_guest_fixture")
    .set({ eventId, userId: "guest_fixture", status: "registered", guestEmail: "guest@example.org" });
  await db.doc("broadcastLimits/club-" + clubId).delete();
  await nextWindow();
  const eventUpdate = {
    id: id + 33,
    title: "Meet by the front desk",
    body: "Use the entrance across from the library.",
    audience: String(eventId),
  };
  assert.equal((await call("postAnnouncement", { ...eventUpdate, audience: "all" }, "host")).status, 400);
  assert.equal((await call("postAnnouncement", eventUpdate, "classmate")).status, 403);
  await ok("postAnnouncement", eventUpdate, "student");
  assert.deepEqual((await db.doc("announcementTargets/" + eventUpdate.id).get()).get("recipients"), [
    actor.classmate.uid,
  ]);
  assert.equal(
    (await db.doc("users/" + actor.classmate.uid + "/eventMail/" + eventUpdate.id).get()).get("eventTitle"),
    "Food pantry service"
  );
  assert.equal((await call("addOfficer", { clubId, address: actor.other.email }, "student")).status, 403);
  await db.doc("memberships/" + clubId + "_" + actor.student.uid).delete();
  assert.deepEqual((await ok("clubAnnouncementList", {}, "student")).items, []);
});

test("club credit uses the approved hour ledger and only reaches another active member", async () => {
  const clubId = id + 51,
    creditId = id + 52,
    userId = actor.student.uid;
  await ok(
    "createClub",
    {
      id: clubId,
      short: "CR",
      name: "Credit Club",
      contact: "club@example.org",
      about: "Students who record their community service hours.",
      visibility: "private",
    },
    "host"
  );
  const memberRef = db.doc("memberships/" + clubId + "_" + userId);
  await memberRef.set({ id: clubId + "_" + userId, clubId, userId, name: "Student", role: "member" });
  const serviceDate = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const entry = {
    id: creditId,
    clubId,
    userId,
    date: serviceDate,
    hours: 2.25,
    activity: "Helped sort the pantry donations.",
  };
  assert.equal((await call("creditClubHours", entry, "other")).status, 403);
  assert.equal((await call("creditClubHours", { ...entry, userId: actor.host.uid }, "host")).status, 400);
  assert.equal((await call("creditClubHours", { ...entry, hours: 2.3 }, "host")).status, 400);
  const replies = await Promise.all([
    ok("creditClubHours", entry, "host"),
    ok("creditClubHours", entry, "host"),
  ]);
  assert.deepEqual(replies[0], replies[1]);
  assert.equal((await db.doc("clubs/" + clubId).get()).get("totalHours"), 2.25);
  assert.equal((await call("creditClubHours", { ...entry, hours: 2.5 }, "host")).status, 409);
  const record = (await db.doc("hourLogs/" + creditId).get()).data();
  assert.equal(record.status, "approved");
  assert.equal(record.source, "coordinator");
  assert.equal(record.hours, 2.25);
  assert.equal(record.creditedBy, actor.host.uid);
  assert.equal((await db.doc("notices/club-credit-" + creditId).get()).get("userId"), userId);
  await memberRef.delete();
  assert.equal((await call("creditClubHours", { ...entry, id: id + 53 }, "host")).status, 404);
});

test("deleting an event cleans up its roster and leaves a cancellation notice", async () => {
  const eventId = id + 41,
    who = actor.other.uid;
  await db.doc("events/" + eventId).set(event(eventId, actor.host.uid));
  await ok("register", { eventId }, "other");
  assert.equal((await call("deleteEvent", { eventId, confirm: true }, "other")).status, 403);
  await ok("deleteEvent", { eventId, confirm: true }, "host");
  await ok("deleteEvent", { eventId, confirm: true }, "host");
  assert.equal((await db.doc("events/" + eventId).get()).exists, false);
  const booking = db.doc("regs/" + eventId + "_" + who),
    notice = db.doc("notices/cancelled-" + eventId + "_" + who);
  assert.equal((await booking.get()).get("status"), "cancelled");
  assert.ok((await db.doc("eventDeletions/" + eventId).get()).get("deletedAt"));
  assert.match((await notice.get()).get("text"), /organizer cancelled/);
});

test("request boundaries reject invalid types and oversized bodies before changing records", async () => {
  assert.deepEqual(await ok("ready"), { version: 1 });
  assert.equal((await call("eventPreview", { code: ["a".repeat(48)] })).status, 400);
  assert.equal((await call("register", { eventId: { value: 1 } }, "student")).status, 400);
  assert.equal((await call("register", { comments: "x".repeat(17000) })).status, 413);
  assert.equal((await call("myEvents", { eventIds: [id + 11] })).status, 401);
  assert.equal((await call("positions", { eventIds: Array(51).fill(2) }, "other")).status, 400);
});

test("concurrent overlapping requests from two devices leave one confirmed booking", async () => {
  const ids = [id + 60, id + 61],
    day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  for (const n of ids) await db.doc("events/" + n).set({ ...event(n, actor.host.uid), date: day });
  const results = await Promise.all(ids.map(eventId => call("register", { eventId }, "other")));
  assert.deepEqual(results.map(x => x.status).sort(), [200, 409]);
  assert.equal((await ok("myEvents", { eventIds: ids }, "other")).length, 1);
});

test("a full waitlist cannot grow through guest signups", async () => {
  const eventId = id + 62;
  await db.doc("events/" + eventId).set(event(eventId, actor.host.uid));
  const { code } = await ok("createLink", { eventId }, "host");
  const batch = db.batch();
  for (let i = 0; i <= 50; i++) {
    const userId = "fixture" + i,
      row = eventId + "_" + userId;
    batch.set(db.doc("regs/" + row), {
      id: row,
      eventId,
      userId,
      status: i ? "waitlist" : "registered",
      hours: 0,
    });
  }
  await batch.commit();
  assert.equal(
    (
      await call("register", {
        code,
        ageConfirmed: true,
        name: "Guest visitor",
        email: "fixture@example.org",
      })
    ).status,
    409
  );
});

test("a manager removal promotes one person, and only a manager can fill a remaining seat with a walk-in", async () => {
  const eventId = id + 80,
    scheduled = {
      ...event(eventId, actor.host.uid),
      date: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10),
    };
  await db.doc("events/" + eventId).set(scheduled);
  await ok("register", { eventId }, "student");
  await ok("register", { eventId }, "classmate");
  const remove = { eventId, userId: actor.student.uid };
  assert.equal((await call("cancel", remove, "other")).status, 403);
  await ok("cancel", remove, "host");
  assert.equal(
    (await db.doc("regs/" + eventId + "_" + actor.classmate.uid).get()).get("status"),
    "registered"
  );
  const walk = { eventId, userId: actor.other.uid, hours: 2 };
  assert.equal((await call("walkIn", walk, "host")).status, 409);
  await db.doc("events/" + eventId).update({ date: "2020-01-01" });
  assert.equal((await call("walkIn", walk, "host")).status, 409);
  await ok("cancel", { eventId, userId: actor.classmate.uid }, "host");
  assert.equal((await call("walkIn", walk, "student")).status, 403);
  assert.equal((await call("walkIn", { ...walk, userId: actor.host.uid }, "host")).status, 403);
  assert.equal((await call("walkIn", { ...walk, hours: 8 }, "host")).status, 409);
  await ok("walkIn", walk, "host");
  await ok("walkIn", walk, "host");
  assert.equal((await db.doc("regs/" + eventId + "_" + actor.other.uid).get()).get("hours"), 2);
  assert.equal((await db.doc("events/" + eventId).get()).get("registeredCount"), 1);
});

test("the server computes recipients and commits hour decisions with one notice", async () => {
  const clubId = id + 91,
    eventId = id + 92,
    logId = id + 93;
  // A separate creator keeps this fixture independent of the host's existing club count.
  await ok(
    "createClub",
    {
      id: clubId,
      short: "HR",
      name: "Garden club",
      contact: "garden@example.org",
      about: "A club for the community garden.",
      visibility: "private",
    },
    "other"
  );
  const decision = { id: logId, status: "approved", note: "" };
  const student = actor.student.uid;
  await ok("joinClub", { code: (await db.doc("clubSecrets/" + clubId).get()).get("code") }, "student");
  await db
    .doc("hourLogs/" + logId)
    .set({ id: logId, userId: student, status: "pending", clubId, hours: 2, place: "Garden" });
  assert.equal((await call("reviewHours", decision, "student")).status, 403);
  assert.equal((await call("reviewHours", decision, "host")).status, 403);
  await ok("reviewHours", decision, "other");
  await ok("reviewHours", decision, "other");
  assert.equal((await db.doc("notices/log-" + logId + "-approved").get()).get("userId"), student);
  assert.equal((await db.doc("hourLogs/" + logId).get()).get("reviewerId"), actor.other.uid);
  assert.equal(
    (await call("reviewHours", { ...decision, status: "rejected", note: "Changed my mind" }, "other")).status,
    409
  );
  await db.doc("events/" + eventId).set({
    ...event(eventId, actor.host.uid),
    date: new Date(Date.now() + 17 * 86400000).toISOString().slice(0, 10),
  });
  await ok("register", { eventId }, "student");
  const post = {
    id: id + 94,
    title: "Parking details",
    body: "Park near the school.",
    audience: String(eventId),
    recipientIds: [actor.other.uid],
  };
  assert.equal((await call("postAnnouncement", post, "host")).status, 400);
  delete post.recipientIds;
  assert.equal((await call("postAnnouncement", post, "other")).status, 403);
  await ok("postAnnouncement", post, "host");
  await ok("postAnnouncement", post, "host");
  assert.deepEqual((await db.doc("announcementTargets/" + post.id).get()).get("recipients"), [student]);
});

test("open clubs track attendance without issuing membership codes or granting access to volunteers", async () => {
  const clubId = id + 201,
    eventId = id + 202;
  const data = {
    id: clubId,
    short: "OC",
    name: "Open community club",
    contact: "open@example.org",
    about: "Community volunteers helping at the food pantry.",
    visibility: "public",
  };
  const goal = { hours: 10, label: "Fall", start: "2026-09-01", end: "2026-12-01", emailAlerts: false };
  assert.equal((await call("createClub", { ...data, req: goal }, "other")).status, 400);
  await ok("createClub", data, "other");
  assert.equal((await db.doc("clubSecrets/" + clubId).get()).exists, false);
  assert.equal((await db.collection("joinCodes").where("clubId", "==", clubId).get()).empty, true);
  assert.equal((await db.doc("memberships/" + clubId + "_" + actor.other.uid).get()).get("role"), "owner");
  await db
    .doc("events/" + eventId)
    .set({ ...event(eventId, actor.other.uid, clubId, 4), date: "2099-04-29" });
  assert.equal((await ok("register", { eventId, comments: "" }, "classmate")).status, "registered");
  assert.equal((await db.doc("memberships/" + clubId + "_" + actor.classmate.uid).get()).exists, false);
  assert.equal((await call("createLink", { eventId }, "classmate")).status, 403);
  const { code } = await ok("createLink", { eventId }, "other");
  assert.equal((await ok("eventPreview", { code })).event.id, undefined);
  assert.equal(
    (
      await ok("register", {
        code,
        ageConfirmed: true,
        name: "Sam Hill",
        email: "open-guest@example.org",
        comments: "",
      })
    ).status,
    "registered"
  );
  assert.equal((await db.collection("memberships").where("clubId", "==", clubId).get()).size, 1);
  const update = { clubId, body: "A club message.", requestId: "ea618eb9-340b-409c-a46d-51ebed389178" };
  assert.equal((await call("postClubAnnouncement", update, "other")).status, 403);
  await db.doc("events/" + eventId).update({ date: "2001-01-01" });
  assert.equal((await call("createLink", { eventId }, "other")).status, 409);
  assert.notEqual((await call("eventPreview", { code })).status, 200);
});

test("members cannot promote themselves, write club updates, kick, credit or read audit logs", async () => {
  const clubId = id + 310,
    owner = "classmate",
    volunteer = "other",
    userId = actor[volunteer].uid;
  const club = {
    id: clubId,
    name: "Arts Club",
    short: "ART",
    contact: "art@example.org",
    about: "Helping students access painting lessons.",
    visibility: "private",
  };
  assert.equal((await call("createClub", club)).status, 401);
  assert.equal((await call("createClub", { ...club, role: "owner" }, volunteer)).status, 400);
  await ok("createClub", club, owner);
  assert.equal((await call("deleteCheck", {}, owner)).status, 409);
  const code = async () => (await db.doc("clubSecrets/" + clubId).get()).get("code");
  const old = await code();
  await ok("rotateCode", { clubId }, owner);
  assert.equal((await call("joinClub", { code: old }, volunteer)).status, 404);
  const join = { code: await code() };
  assert.equal((await call("joinClub", { ...join, role: "officer" }, volunteer)).status, 400);
  await ok("joinClub", join, volunteer);
  await ok("joinClub", join, volunteer);
  await ok("joinClub", join, "host");
  assert.equal((await db.doc("clubs/" + clubId).get()).get("memberCount"), 3);
  const manager = actor[owner].uid;
  const post = { clubId, body: "Bring brushes on Saturday.", requestId: crypto.randomUUID() };
  const publication = { ...event(id + 311, undefined, clubId), category: "Other", skills: [] };
  const kick = { clubId, userId: actor.host.uid, confirm: true };
  for (const [action, data] of [
    ["addOfficer", { clubId, address: actor[volunteer].email }],
    ["removeMember", kick],
    ["createEvents", { event: publication }],
    ["postClubAnnouncement", post],
    ["audit", { clubId }],
    [
      "creditClubHours",
      {
        clubId,
        userId: actor.host.uid,
        id: id + 312,
        date: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
        hours: 2,
        activity: "Tutored art students.",
      },
    ],
  ])
    assert.equal((await call(action, data, volunteer)).status, 403, action);
  assert.equal((await call("removeMember", { clubId, userId }, owner)).status, 400);
  assert.equal((await call("removeMember", { clubId, userId: manager, confirm: true }, owner)).status, 403);
  const published = await ok("postClubAnnouncement", post, owner);
  assert.deepEqual(await ok("postClubAnnouncement", post, owner), published);
  assert.equal(
    (await call("postClubAnnouncement", { ...post, requestId: crypto.randomUUID() }, owner)).status,
    429
  );
  const membership = db.doc("memberships/" + clubId + "_" + userId);
  assert.equal((await membership.get()).get("unread"), 1);
  const receipt = { notices: [], announcements: [], clubs: [published.id] };
  await ok("readInbox", receipt, volunteer);
  await ok("readInbox", receipt, volunteer);
  assert.equal((await membership.get()).get("unread"), 0);
  assert.equal((await db.doc("memberships/" + clubId + "_" + actor.host.uid).get()).get("unread"), 1);
  await ok("removeMember", kick, owner);
  await ok("joinClub", join, "host");
  assert.equal(
    (await ok("clubAnnouncementList", {}, "host")).items.some(r => r.id === published.id),
    false
  );
  await ok("readInbox", receipt, "host");
  assert.equal((await db.doc("memberships/" + clubId + "_" + actor.host.uid).get()).get("unread") || 0, 0);
  const history = await ok("audit", { clubId, limit: 1 }, owner);
  assert.equal(history.items.length, 1);
  assert.ok(history.cursor);
  assert.equal(history.items[0].action, "removeMember");
  assert.equal(
    (await ok("audit", { clubId, limit: 1, cursor: history.cursor }, owner)).items[0].action,
    "postClubAnnouncement"
  );
  assert.equal((await call("audit", { clubId, cursor: "malformed" }, owner)).status, 400);
});

test("guest service counts only toward club totals, and stale bulk attendance is rejected", async () => {
  const clubId = id + 320,
    eventId = id + 321,
    owner = "classmate";
  await ok(
    "createClub",
    {
      id: clubId,
      name: "Pantry Club",
      short: "PAN",
      contact: "art@example.org",
      about: "Helping students pack and deliver supplies.",
      visibility: "private",
    },
    owner
  );
  const scheduled = {
    ...event(eventId, undefined, clubId, 4),
    date: "2097-01-04",
    skills: [],
    category: "Food Pantry",
    address: { street: "1200 Main Street", city: "Boston", state: "MA", zip: "02108" },
  };
  const { address, ...incomplete } = scheduled;
  assert.equal((await call("createEvents", { event: incomplete }, owner)).status, 400);
  assert.equal(
    (await call("lookupEventAddress", { query: "1200 Main Street", clubId }, "other")).status,
    403
  );
  const { receipt } = require("../functions/address-lookup");
  const point = { lat: 42.36, lon: -71.06 };
  const proof = receipt("local-synthetic-traffic", actor[owner].uid, { address, point });
  assert.equal(
    (await call("createEvents", { event: { ...scheduled, venueName: "A".repeat(81) } }, owner)).status,
    400
  );
  await ok("createEvents", { event: { ...scheduled, addressProof: proof, venueName: "Pantry Hall" } }, owner);
  const published = (await db.doc("events/" + eventId).get()).data();
  assert.deepEqual(published.addressPoint, point);
  assert.equal(published.addressProof, undefined);
  assert.equal(published.venueName, "Pantry Hall");
  assert.equal(published.location, "Pantry Hall — 1200 Main Street, Boston, MA 02108");
  assert.deepEqual(published.address, scheduled.address);
  const { code } = await ok("createLink", { eventId }, owner);
  const guest = {
    code,
    ageConfirmed: true,
    name: "Guest Visitor",
    email: actor.other.email,
    comments: "Guest pass.",
  };
  await ok("register", guest);
  await ok("register", { ...guest, email: guest.email.toUpperCase() });
  const reg = await db.collection("regs").where("eventId", "==", eventId).limit(4).get();
  assert.equal(reg.size, 1);
  const userId = reg.docs[0].get("userId");
  const shift = db.doc("events/" + eventId),
    total = async () => (await db.doc("clubs/" + clubId).get()).get("totalHours");
  const checkin = {
    eventId,
    hours: 2,
    expected: 1,
    rosterVersion: String((await shift.get()).get("version")),
  };
  assert.equal((await call("checkInAll", checkin, owner)).status, 409);
  await shift.update({ date: "2020-01-01" });
  assert.equal((await call("checkInAll", checkin, "other")).status, 403);
  await ok("checkInAll", checkin, owner);
  assert.equal((await call("checkInAll", checkin, owner)).status, 409);
  assert.equal(await total(), 2);
  assert.equal((await db.doc("clubTotals/" + clubId + "_" + userId).get()).exists, false);
  assert.equal((await db.doc("clubTotals/" + clubId + "_" + actor.other.uid).get()).exists, false);
  assert.equal(
    (await call("attendance", { eventId, userId, hours: 13, status: "attended" }, owner)).status,
    400
  );
  await ok("attendance", { eventId, userId, hours: 0, status: "no-show" }, owner);
  assert.equal(await total(), 0);
  assert.equal(
    (await call("editEvent", { event: scheduled, requestId: crypto.randomUUID() }, owner)).status,
    409
  );
});

test("manual hour reminders deliver privately only to selected eligible members", async () => {
  const clubId = id + 490;
  const { day, plusDays } = require("../functions/workspace");
  const today = day();
  await ok(
    "createClub",
    {
      id: clubId,
      short: "AL",
      name: "Service club",
      contact: "alerts@example.org",
      about: "Students volunteer in a school service program.",
      visibility: "private",
      req: { hours: 20, label: "Term", start: plusDays(today, -10), end: plusDays(today, 10), alertGap: 2 },
    },
    "host"
  );
  const code = (await db.doc("clubSecrets/" + clubId).get()).get("code");
  await ok("joinClub", { code }, "student");
  await ok("joinClub", { code }, "classmate");
  assert.equal((await call("previewHourReminders", { clubId }, "student")).status, 403);
  const preview = await ok("previewHourReminders", { clubId }, "host");
  assert.equal(preview.date, today);
  assert.deepEqual(
    preview.rows.map(member => member.userId).sort(),
    [actor.classmate.uid, actor.student.uid].sort()
  );
  assert.ok(preview.rows.every(member => member.expected === 10 && !("email" in member)));
  const selected = { clubId, date: today, userIds: [actor.student.uid, actor.other.uid], confirm: true };
  assert.equal((await call("sendHourReminders", selected, "student")).status, 403);
  assert.equal((await db.collection("notices").where("clubId", "==", clubId).get()).size, 0);
  const sent = await Promise.all([
    ok("sendHourReminders", selected, "host"),
    ok("sendHourReminders", selected, "host"),
  ]);
  assert.deepEqual(sent.map(result => result.sent).sort(), [0, 1]);
  const notices = await db.collection("notices").where("clubId", "==", clubId).get();
  assert.equal(notices.size, 1);
  assert.equal(notices.docs[0].get("userId"), actor.student.uid);
  assert.equal(notices.docs[0].get("kind"), "hourReminder");
  assert.equal(notices.docs[0].get("read"), false);
  const refreshed = await ok("previewHourReminders", { clubId }, "host");
  assert.deepEqual(
    refreshed.rows.map(member => member.userId),
    [actor.classmate.uid]
  );
});

test("SchooLinks PDF statuses and club totals are applied once from the report", async () => {
  const clubId = id + 401;
  await ok(
    "createClub",
    {
      id: clubId,
      short: "IMP",
      name: "School service",
      contact: "clubs@example.org",
      about: "Students volunteer for local programs each month.",
      visibility: "private",
    },
    "host"
  );
  const code = (await db.doc("clubSecrets/" + clubId).get()).get("code");
  await ok("joinClub", { code }, "student");
  await ok("joinClub", { code }, "classmate");
  const date = require("../functions/workspace").day();
  const report = require("./schoolinks-fixture.cjs");
  const request = { clubId, pdf: report(date).toString("base64"), rows: [0, 1, 2], confirm: true };
  assert.equal((await call("importSchoolinksHours", request, "other")).status, 403);
  assert.equal(
    (await call("importSchoolinksHours", { ...request, status: "approved" }, "student")).status,
    400
  );
  assert.deepEqual(await ok("importSchoolinksHours", request, "student"), {
    approved: 1,
    pending: 1,
    duplicates: 0,
    skipped: 1,
  });
  assert.deepEqual(await ok("importSchoolinksHours", request, "student"), {
    approved: 0,
    pending: 0,
    duplicates: 2,
    skipped: 1,
  });
  await ok("importSchoolinksHours", { ...request, rows: [1] }, "classmate");
  await ok("importSchoolinksHours", { ...request, rows: [1] }, "host");
  const docs = (await db.collection("hourLogs").where("clubId", "==", clubId).get()).docs;
  assert.equal(docs.length, 4);
  assert.equal(docs.filter(doc => doc.get("autoConfirmed") === true).length, 1);
  const total = async () => Math.round((await db.doc("clubs/" + clubId).get()).get("totalHours") * 100);
  assert.equal(await total(), 233);
  const batch = {
    clubId,
    ids: docs
      .filter(doc => doc.get("status") === "pending" && doc.get("userId") !== actor.host.uid)
      .map(doc => doc.get("id")),
    confirm: true,
  };
  const own = docs.find(doc => doc.get("userId") === actor.host.uid).get("id");
  assert.equal((await call("approveHourBatch", batch, "classmate")).status, 403);
  assert.equal((await call("approveHourBatch", { ...batch, ids: [...batch.ids, own] }, "host")).status, 403);
  await nextWindow();
  const updated = { ...request, pdf: report(date, "Approved").toString("base64"), rows: [1] };
  assert.deepEqual(await ok("importSchoolinksHours", updated, "student"), {
    approved: 1,
    pending: 0,
    duplicates: 0,
    skipped: 0,
  });
  assert.equal(await total(), 383);
  const classmateId = docs.find(doc => doc.get("userId") === actor.classmate.uid).get("id");
  assert.deepEqual(await ok("approveHourBatch", { ...batch, ids: [classmateId] }, "host"), { approved: 1 });
  assert.deepEqual(await ok("approveHourBatch", { ...batch, ids: [classmateId] }, "host"), { approved: 0 });
  assert.equal((await db.doc("hourLogs/" + own).get()).get("status"), "pending");
  assert.equal(await total(), 533);
  assert.equal(
    Math.round((await db.doc("clubTotals/" + clubId + "_" + actor.student.uid).get()).get("hours") * 100),
    383
  );
});

test("public address preview cannot obtain live proofs or send organizer fields", async () => {
  const query = "20700 Kingsland Blvd";
  assert.equal((await call("lookupEventAddress", { query, clubId: null })).status, 401);
  assert.equal((await call("lookupEventAddress", { query, clubId: null }, "student")).status, 403);
  assert.equal((await call("demoAddress", { query, clubId: id })).status, 400);
  assert.equal((await call("demoAddress", { query: "bad" })).status, 400);
  const counter = db.doc("dailyUsage/demoAddresses");
  await counter.set({
    day: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date()),
    count: 30,
  });
  assert.equal((await call("demoAddress", { query })).status, 429);
});

test("officers can check in one or all on the Central service date and afterwards, never early or for themselves", async () => {
  const clubId = id + 801,
    eventId = id + 802;
  const owner = actor.host.uid,
    officer = actor.classmate.uid;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", dateStyle: "short" }).format(
    new Date()
  );
  await db.doc("clubs/" + clubId).set({ id: clubId, createdBy: owner, totalHours: 0 });
  await db.doc("memberships/" + clubId + "_" + officer).set({ userId: officer, clubId, role: "officer" });
  const shift = db.doc("events/" + eventId);
  await shift.set({ ...event(eventId, owner, clubId, 6), version: 1 });
  const record = uid => db.doc("regs/" + eventId + "_" + uid);
  for (const userId of [officer, owner, actor.student.uid, actor.other.uid, "waiting", "missed"]) {
    const ref = record(userId);
    await ref.set({
      id: ref.id,
      userId,
      eventId,
      hours: 0,
      status: userId === "waiting" ? "waitlist" : userId === "missed" ? "no-show" : "registered",
    });
  }
  const one = { eventId, userId: actor.student.uid, hours: 2, status: "attended", fromStatus: "registered" };
  const all = { eventId, hours: 2, expected: 2, rosterVersion: "2" };
  assert.equal((await call("attendance", one, "classmate")).status, 409);
  assert.equal(
    (await call("checkInAll", { ...all, expected: 3, rosterVersion: "1" }, "classmate")).status,
    409
  );
  await shift.update({ date: today });
  assert.equal((await call("attendance", { ...one, userId: officer }, "classmate")).status, 403);
  assert.equal((await call("attendance", one, "other")).status, 403);
  await ok("attendance", one, "classmate");
  assert.equal((await call("attendance", one, "classmate")).status, 409);
  await ok("checkInAll", all, "classmate");
  assert.equal((await record(officer).get()).get("status"), "registered");
  assert.equal((await record("waiting").get()).get("status"), "waitlist");
  assert.equal((await record("missed").get()).get("status"), "no-show");
  assert.equal((await db.doc("clubs/" + clubId).get()).get("totalHours"), 6);
  await shift.update({ date: "2020-04-11" });
  await ok("attendance", { ...one, status: "registered", fromStatus: "attended", hours: 0 }, "classmate");
  await ok("checkInAll", { ...all, expected: 1, rosterVersion: "4" }, "classmate");
  assert.equal((await record(one.userId).get()).get("hours"), 2);
  assert.equal((await db.doc("clubs/" + clubId).get()).get("totalHours"), 6);
});

test("attendance locks the schedule while allowing unrelated edits", async () => {
  const eventId = id + 805;
  const eventRef = db.doc("events/" + eventId);
  // Seed a future date to prove the lock is independent of the past-event guard.
  const original = {
    ...event(eventId, undefined, null, 4),
    category: "Other",
    skills: [],
    date: "2098-04-05",
  };
  await eventRef.set({ ...original, postedBy: actor.host.uid });
  const userId = actor.student.uid;
  await db.doc("regs/" + eventId + "_" + userId).set({ eventId, userId, status: "attended", hours: 2 });
  const edit = changes =>
    call("editEvent", { event: { ...original, ...changes }, requestId: crypto.randomUUID() }, "host");
  const moved = await edit({ start: "08:00" });
  assert.equal(moved.status, 409);
  assert.match(JSON.stringify(moved.body), /attendance/);
  assert.equal((await edit({ title: "Updated pantry service" })).status, 200);
  const saved = (await eventRef.get()).data();
  assert.equal(saved.start, "09:00");
  assert.equal(saved.title, "Updated pantry service");
});

test("permanent club closure requires the owner, typed name and resolved obligations, and preserves private service", async () => {
  const clubId = id + 810,
    eventId = id + 811,
    owner = "other",
    uid = actor[owner].uid;
  const userId = actor.student.uid,
    name = "Service Circle",
    contact = "office@example.org";
  await ok(
    "createClub",
    {
      id: clubId,
      name,
      contact,
      short: "SC",
      about: "Serve the local community together.",
      visibility: "private",
    },
    owner
  );
  const code = (await db.doc("clubSecrets/" + clubId).get()).get("code");
  const deletion = { clubId, name, confirm: true };
  await db.doc("memberships/" + clubId + "_" + userId).set({ clubId, userId, role: "officer" });
  assert.equal((await call("archiveClub", deletion, "student")).status, 403);
  await db.doc("users/" + actor.host.uid).update({ admin: true });
  try {
    assert.equal((await call("archiveClub", deletion, "host")).status, 403);
  } finally {
    await db.doc("users/" + actor.host.uid).update({ admin: false });
  }
  assert.equal((await call("archiveClub", { ...deletion, confirm: false }, owner)).status, 400);
  assert.equal((await call("archiveClub", { ...deletion, name: "Wrong name" }, owner)).status, 409);
  const log = db.doc("hourLogs/" + (id + 812));
  await log.set({
    id: id + 812,
    clubId,
    userId,
    date: "2021-01-01",
    hours: 3,
    place: "Shelter",
    status: "pending",
  });
  assert.equal((await call("archiveClub", deletion, owner)).status, 409);
  await log.update({ status: "approved" });
  const shift = db.doc("events/" + eventId);
  await shift.set(event(eventId, uid, clubId, 2));
  assert.equal((await call("archiveClub", deletion, owner)).status, 409);
  await shift.update({ date: "2021-01-01" });
  const record = db.doc("regs/" + eventId + "_" + userId);
  await record.set({
    id: record.id,
    userId,
    eventId,
    status: "attended",
    hours: 2,
    participantEmail: "not-kept@example.org",
  });
  await db
    .doc("regs/" + eventId + "_guest")
    .set({ eventId, userId: "guest_example", guestEmail: "guest@example.org", status: "attended", hours: 2 });
  await db.doc("clubs/" + clubId + "/announcements/hello").set({ clubId });
  await db.doc("users/" + userId + "/clubMail/hello").set({ clubId });
  await db.doc("eventLinks/" + eventId).set({ digest: "test" });
  await db.doc("workspaceLinks/test").set({ eventId });
  await db.doc("clubTotals/" + clubId + "_" + userId).set({ clubId, userId, hours: 5 });
  assert.equal((await ok("archiveClub", deletion, owner)).cleanupPending, false);
  for (const path of [
    "clubs/" + clubId,
    "memberships/" + clubId + "_" + userId,
    "memberships/" + clubId + "_" + uid,
    "clubSecrets/" + clubId,
    "joinCodes/" + code,
    "events/" + eventId,
    "eventLinks/" + eventId,
    "workspaceLinks/test",
    "regs/" + eventId + "_guest",
    "clubTotals/" + clubId + "_" + userId,
    "users/" + userId + "/clubMail/hello",
    "clubs/" + clubId + "/announcements/hello",
    "clubCleanup/" + clubId,
  ]) {
    assert.equal((await db.doc(path).get()).exists, false, path);
  }
  assert.equal((await call("joinClub", { code }, "student")).status, 404);
  assert.equal((await log.get()).get("clubId"), undefined);
  assert.equal((await log.get()).get("hours"), 3);
  const kept = (await record.get()).data();
  assert.equal(kept.userId, userId);
  assert.equal(kept.serviceEvent.serviceContact, contact);
  assert.equal(kept.serviceEvent.date, "2021-01-01");
  assert.equal(kept.hours, 2);
  assert.equal(kept.eventId, undefined);
  assert.equal(kept.participantEmail, undefined);
});

test("interrupted cleanup resumes without losing or duplicating verified service", async () => {
  const { finishClubCleanup, resumeClubCleanup } = require("../functions/club-cleanup");
  const clubId = id + 901,
    eventId = id + 902,
    cancelledId = id + 903,
    job = db.doc("clubCleanup/" + clubId);
  const batch = db.batch();
  batch.set(job, { clubId, contact: "office@example.org" });
  batch.set(db.doc("events/" + eventId), {
    ...event(eventId, actor.host.uid, clubId, 200),
    date: "2022-01-01",
  });
  for (let n = 0; n < 165; n++) {
    const userId = prefix + "-batch-" + n,
      ref = db.doc("regs/" + eventId + "_" + userId);
    batch.set(ref, { id: ref.id, eventId, userId, status: "attended", hours: 2 });
  }
  const previous = db.doc("eventDeletions/" + cancelledId);
  batch.set(previous, { event: event(cancelledId, actor.host.uid, clubId) });
  const cancelled = db.doc("regs/" + cancelledId + "_" + actor.host.uid);
  batch.set(cancelled, { userId: actor.host.uid, eventId: cancelledId, status: "cancelled" });
  const notice = db.doc("notices/cancelled-" + cancelled.id);
  batch.set(notice, { userId: actor.host.uid, clubId, text: "Cancelled" });
  const message = db.doc("announcements/" + (id + 904)),
    copy = db.doc("users/" + actor.host.uid + "/eventMail/" + message.id);
  batch.set(message, { audience: String(cancelledId) });
  batch.set(db.doc("announcementTargets/" + message.id), { recipients: [actor.host.uid] });
  batch.set(copy, { audience: String(cancelledId) });
  await batch.commit();
  assert.equal(await finishClubCleanup(db, job, 1), false);
  assert.equal((await db.collection("regs").where("eventId", "==", eventId).limit(6).get()).size, 5);
  await resumeClubCleanup(db);
  assert.equal(await finishClubCleanup(db, job), true);
  const rows = await db
    .collection("regs")
    .where("serviceEvent.title", "==", "Food pantry service")
    .limit(300)
    .get();
  const mine = rows.docs.filter(row => row.get("userId").startsWith(prefix + "-batch-"));
  assert.equal(mine.length, 165);
  assert.equal(
    mine.reduce((sum, row) => sum + row.get("hours"), 0),
    330
  );
  assert.equal((await previous.get()).get("event"), undefined);
  assert.equal((await notice.get()).get("clubId"), null);
  for (const ref of [job, cancelled, message, copy]) assert.equal((await ref.get()).exists, false);
});

test("account deletion during club cleanup updates only the remaining club", async () => {
  const userId = actor.retiring.uid,
    active = id + 952,
    closed = id + 953;
  const club = db.doc("clubs/" + active);
  await club.set({ id: active, createdBy: actor.host.uid, memberCount: 2 });
  const membership = clubId => db.doc("memberships/" + clubId + "_" + userId);
  for (const clubId of [active, closed]) {
    await membership(clubId).set({ clubId, userId, role: "member" });
  }
  await db.doc("clubCleanup/" + closed).set({ clubId: closed });
  await ok("deleteProfile", { confirm: true }, "retiring");
  assert.equal((await db.doc("users/" + userId).get()).exists, false);
  assert.equal((await club.get()).get("memberCount"), 1);
  assert.equal((await membership(active).get()).exists, false);
  assert.equal((await membership(closed).get()).exists, true);
  assert.equal((await db.doc("clubs/" + closed).get()).exists, false);
});
