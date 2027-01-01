"use strict";

const { initializeApp } = require("firebase-admin/app");
const { projection } = require("./directory");
const { getFirestore } = require("firebase-admin/firestore");

const [projectId, mode] = process.argv.slice(2);
if (!projectId || !/^[a-z][a-z0-9-]{3,62}$/.test(projectId) || (mode && mode !== "--apply")) {
  console.error("Usage: node functions/migrate-workspace.js PROJECT_ID [--apply]");
  process.exit(1);
}
initializeApp({ projectId });
const db = getFirestore();

async function bounded(collection) {
  const docs = [];
  let cursor;
  for (let i = 0; i < 25; i++) {
    const base = db.collection(collection);
    const page = await (cursor ? base.startAfter(cursor) : base).limit(100).get();
    docs.push(...page.docs);
    if (page.size < 100) return { docs };
    cursor = page.docs.at(-1);
  }
  throw new Error("Migration stopped before writing. Split this dataset into smaller runs.");
}
async function migrate() {
  const [users, clubs, events, regs, members] = await Promise.all(
    ["users", "clubs", "events", "regs", "memberships"].map(bounded)
  );
  const holdsSpot = new Set(["registered", "attended", "no-show"]),
    counts = new Map();
  for (const reg of regs.docs) {
    if (!holdsSpot.has(reg.get("status"))) continue;
    const event = reg.get("eventId");
    counts.set(event, (counts.get(event) || 0) + 1);
  }
  const directory = new Map(),
    updates = new Map();
  const entries = await bounded("directory");
  const existing = new Map(entries.docs.map(d => [d.id, d.data()]));
  let incomplete = 0;
  for (const user of users.docs) {
    const data = projection(user.data(), user.id),
      old = existing.get(user.id);
    if (!data) {
      incomplete++;
      continue;
    }
    if (
      !old ||
      Object.keys(old).length !== Object.keys(data).length ||
      Object.keys(data).some(k => old[k] !== data[k])
    ) {
      directory.set(db.doc("directory/" + user.id), data);
    }
  }
  if (incomplete) console.warn("Incomplete profiles skipped for the directory:", incomplete);
  function record(snapshot, fields) {
    const changed = Object.fromEntries(
      Object.entries(fields).filter(([key, value]) => snapshot.get(key) !== value)
    );
    if (Object.keys(changed).length) updates.set(snapshot.ref, changed);
  }
  for (const user of users.docs) if (user.get("role") === "coordinator") record(user, { organizer: true });
  const publicIds = new Set();
  for (const club of clubs.docs) {
    const id = club.get("id");
    if (club.get("visibility") === "public") publicIds.add(id);
    record(club, {
      visibility: club.get("visibility") || "private",
      memberCount: members.docs.filter(m => m.get("clubId") === id).length,
    });
  }
  for (const event of events.docs)
    record(event, {
      clubId: event.get("clubId") ?? null,
      version: event.get("version") || 1,
      discoverable: !event.get("clubId") || publicIds.has(event.get("clubId")),
      registeredCount: counts.get(event.get("id")) || 0,
      waitlistCount: regs.docs.filter(
        r => r.get("eventId") === event.get("id") && r.get("status") === "waitlist"
      ).length,
    });
  console.log(
    `${projectId}: ${mode ? "applying" : "dry run for"} ${updates.size} profile, club, and event updates, ${directory.size} directory entries.`
  );
  if (mode) {
    const writer = db.bulkWriter();
    const writes = [...updates].map(([ref, fields]) => writer.update(ref, fields));
    for (const [ref, fields] of directory) writes.push(writer.set(ref, fields));
    await Promise.all([...writes, writer.close()]);
  }
}

migrate().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
