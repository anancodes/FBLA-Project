const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  limit,
  setDoc,
  updateDoc,
  where,
} = require("firebase/firestore");

const projectId = "demo-volunteerhub";
const emulator = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8875";
const endpoint = /^(127[.]0[.]0[.]1|localhost):([0-9]+)$/.exec(emulator);
if (!endpoint) throw Error("Rules tests require a loopback emulator.");

let env;
const session = (id, verified = true) =>
  env.authenticatedContext(id, { email_verified: verified }).firestore();
const list = (db, name, ...filters) => getDocs(query(collection(db, name), ...filters, limit(100)));
test.before(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: endpoint[1],
      port: Number(endpoint[2]),
      rules: fs.readFileSync(path.resolve(__dirname, "../volunteerhub-web/vh-web/firestore.rules"), "utf8"),
    },
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    const users = ["owner", "officer", "member", "outsider", "admin", "coordinator"];
    const fixtures = {
      "settings/org": { name: "Service" },
      "clubs/7": { id: 7, createdBy: "owner", visibility: "private" },
      "events/8": { id: 8, clubId: 7, discoverable: false },
      "events/9": { id: 9, clubId: null, postedBy: "coordinator", discoverable: true },
      "regs/8_member": { eventId: 8, userId: "member", participantEmail: "member@example.org" },
      "regs/8_guest": { eventId: 8, userId: "guest", guestEmail: "guest@example.org" },
      "hourLogs/1": { clubId: 7, userId: "member", hours: 2 },
      "clubSecrets/7": { code: "PRIVATE" },
      "users/member/eventMail/1": { id: 1, body: "Message" },
      "announcements/1": { audience: "8", authorId: "owner" },
      "announcements/2": { audience: "all", authorId: "coordinator" },
      "notices/1": { userId: "member" },
      "concerns/1": { userId: "member" },
    };
    for (const id of users) {
      fixtures["users/" + id] = {
        id,
        email: id + "@example.org",
        admin: id === "admin",
        organizer: id === "coordinator",
        verified: id === "coordinator",
      };
      fixtures["directory/" + id] = { id, name: id };
      if (["owner", "officer", "member"].includes(id))
        fixtures["memberships/7_" + id] = { role: id, userId: id, clubId: 7 };
    }
    await Promise.all(Object.entries(fixtures).map(([key, record]) => setDoc(doc(db, key), record)));
  });
});
test.after(() => env.cleanup());

test("anonymous, unverified and missing profiles cannot list workspace data", async () => {
  for (const db of [env.unauthenticatedContext().firestore(), session("member", false), session("missing")]) {
    await assertSucceeds(getDoc(doc(db, "settings/org")));
    await assertFails(list(db, "events", where("discoverable", "==", true)));
    await assertFails(list(db, "clubs"));
  }
});
test("server owns every write including admin edits, self-promotion and ledgers", async () => {
  for (const id of ["member", "admin"]) {
    const db = session(id);
    await assertFails(updateDoc(doc(db, "users/" + id), { admin: true }));
    await assertFails(deleteDoc(doc(db, "clubs/7")));
    for (const name of [
      "memberships",
      "clubs",
      "events",
      "hourLogs",
      "regs",
      "audit",
      "announcements",
      "directory",
      "users",
      "mailPrivate",
      "requestLimits",
    ]) {
      await assertFails(setDoc(doc(db, name + "/new"), { role: "owner", verified: true, userId: id }));
    }
  }
});
test("profiles and personal inboxes are private, and lists require a hard cap", async () => {
  const own = session("member");
  await assertSucceeds(getDoc(doc(own, "users/member")));
  await assertFails(getDocs(collection(own, "clubs")));
  await assertFails(getDocs(query(collection(own, "clubs"), limit(101))));
  await assertSucceeds(list(own, "users/member/eventMail"));
  await assertSucceeds(list(own, "notices", where("userId", "==", "member")));
  for (const id of ["officer", "admin", "coordinator", "outsider"]) {
    const db = session(id);
    await assertFails(getDoc(doc(db, "users/member")));
    await assertFails(list(db, "users/member/eventMail"));
    await assertFails(list(db, "notices", where("userId", "==", "member")));
    await assertFails(list(db, "announcements"));
  }
  await assertSucceeds(list(own, "announcements", where("audience", "==", "all")));
  await assertFails(list(own, "directory"));
  const directory = await assertSucceeds(list(session("coordinator"), "directory"));
  assert.ok(directory.docs.every(d => !("email" in d.data())));
});
test("a private event is visible to members, and only its managers see the full roster and codes", async () => {
  for (const id of ["member", "outsider", "coordinator", "officer", "owner"]) {
    const db = session(id);
    const manage = ["officer", "owner"].includes(id);
    const access = manage ? assertSucceeds : assertFails;
    await assertSucceeds(list(db, "events", where("discoverable", "==", true)));
    await (manage || id === "member" ? assertSucceeds : assertFails)(
      list(db, "events", where("clubId", "==", 7))
    );
    await access(list(db, "regs", where("eventId", "==", 8)));
    await access(list(db, "memberships", where("clubId", "==", 7)));
    await access(list(db, "hourLogs", where("clubId", "==", 7)));
    await access(getDoc(doc(db, "clubSecrets/7")));
    await assertSucceeds(list(db, "regs", where("userId", "==", id)));
    for (const name of [
      "requestLimits",
      "joinCodes",
      "eventLinks",
      "audit",
      "mailPrivate",
      "workspaceLinks",
    ]) {
      await assertFails(getDoc(doc(db, name + "/7")));
    }
  }
});
