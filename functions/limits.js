"use strict";

const { createHmac, randomInt } = require("node:crypto");
const { Timestamp } = require("firebase-admin/firestore");
const { windowLimit } = require("./guard");

// A warm process can reject a burst cheaply. Only the database can grant quota.
const localLimit = windowLimit(8192);
const perAccount = {
  previewHourReminders: 8,
  sendHourReminders: 3,
  createProfile: 3,
  requestOrganizer: 2,
  reportEvent: 4,
  createClub: 2,
  archiveClub: 5,
  createEvents: 5,
  importSchoolinksHours: 6,
  approveHourBatch: 6,
  joinClub: 8,
  addOfficer: 5,
  postAnnouncement: 3,
  postClubAnnouncement: 5,
  register: 10,
  createLink: 12,
  deleteCheck: 3,
  deleteProfile: 2,
  rotateCode: 3,
  lookupEventAddress: 12,
  sendVerificationCode: 3,
  verifyEmailCode: 10,
};

function tooMany() {
  const e = new Error("Too many requests. Wait a minute and try again.");
  e.status = 429;
  e.public = true;
  throw e;
}

async function consume(db, { ip, uid, action, data, secret, now = Date.now() }) {
  if (!ip || !secret) throw new Error("Request identity unavailable");
  const digest = key => createHmac("sha256", secret).update(key).digest("hex");
  const guest = !uid && action === "register";
  const rules = [["ip", ip, 180, guest ? 12 : action === "demoAddress" ? 8 : action === "ready" ? 25 : 120]];
  if (uid) rules.push(["user", uid, 90, perAccount[action] || 45]);
  if (data.code && ["register", "eventPreview"].includes(action)) {
    rules.push(["link", data.code, 150, 100]);
  }
  if (action === "postClubAnnouncement" || action === "postAnnouncement") {
    // Scope gating happens in the authorized transaction so strangers cannot spend a club's allowance.
    rules[0][3] = 20;
  }
  const minute = Math.floor(now / 60000);
  const keys = rules.map(([type, key, total, max]) => {
    const hash = digest(type + ":" + key);
    if (!localLimit(hash, total)) tooMany();
    return { ref: db.doc("requestLimits/" + hash), total, max };
  });
  // Split a conservative daily admission budget over independent shards.
  // Reserve before business operations. Denials never create more work.
  // Firestore refreshes Spark quotas around midnight Pacific.
  // Only reserve a small request allowance here. Charge additional work
  // inside an authorized transaction, never from untrusted list sizes.
  const budget = db.doc("dailyUsage/" + randomInt(8));
  const base = { reads: 14, writes: 1 + keys.length + 6, deletes: 1 };
  await db.runTransaction(async tx => {
    const [usage, ...docs] = await tx.getAll(budget, ...keys.map(key => key.ref));
    reserve(tx, usage, base, now);
    const pending = docs.map((doc, i) => {
      const prior = doc.data();
      const counts = prior?.minute === minute ? prior.counts : {};
      const total = (counts.total || 0) + 1;
      const count = (counts[action] || 0) + 1;
      if (total > keys[i].total || count > keys[i].max) tooMany();
      return {
        minute,
        counts: { ...counts, total, [action]: count },
        expiresAt: Timestamp.fromMillis(now + 86400000),
      };
    });
    pending.forEach((value, i) => tx.set(keys[i].ref, value));
  });
}

const quotaDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" });
function reserve(tx, usage, cost, now) {
  const day = quotaDate.format(now),
    next = { day };
  for (const [meter, max] of Object.entries({ reads: 4000, writes: 1900, deletes: 1900 })) {
    next[meter] = (usage.get("day") === day ? usage.get(meter) : 0) + cost[meter];
    if (!Number.isFinite(next[meter]) || next[meter] > max) {
      throw Object.assign(
        new Error("Daily service capacity reached. Try again after midnight Pacific time."),
        { status: 429, public: true, daily: true }
      );
    }
  }
  tx.set(usage.ref, next);
}

// A rejected broadcast or forged request should never be billed for hundreds
// of fan-out writes. Queue changes until all validation and budget reads finish.
// The transaction still locks every record it reads and retries as one unit.
function meteredTransaction(db, fn, options) {
  return db.runTransaction(async tx => {
    let reads = 0,
      deletes = 0;
    const writes = [];
    const context = {
      async get(ref) {
        const snapshot = await tx.get(ref);
        reads += Math.max(1, snapshot.size || 1);
        return snapshot;
      },
      async getAll(...refs) {
        const result = await tx.getAll(...refs);
        reads += result.length;
        return result;
      },
    };
    for (const operation of ["set", "create", "update", "delete"]) {
      context[operation] = (...args) => {
        if (writes.length >= 499) throw new Error("Transaction exceeds the write limit");
        if (operation === "delete") deletes++;
        writes.push(() => tx[operation](...args));
      };
    }
    const result = await fn(context);
    const extra = {
      reads: Math.max(0, reads - 6),
      writes: Math.max(0, writes.length - deletes - 6),
      deletes: Math.max(0, deletes - 1),
    };
    if (extra.reads || extra.writes || extra.deletes) {
      const usage = await tx.get(db.doc("dailyUsage/" + randomInt(8)));
      extra.writes++;
      reserve(tx, usage, extra, Date.now());
    }
    for (const write of writes) write();
    return result;
  }, options);
}

// Spark has no free managed TTL. Delete expired buckets in bounded transactions
// so the job can never delete a refreshed counter read by a concurrent request.
async function pruneLimits(db) {
  for (let page = 0; page < 5; page++) {
    const count = await db.runTransaction(async tx => {
      const stale = await tx.get(
        db.collection("requestLimits").where("expiresAt", "<", Timestamp.now()).limit(100)
      );
      stale.docs.forEach(doc => tx.delete(doc.ref));
      return stale.size;
    });
    if (count < 100) break;
  }
}
module.exports = { consume, meteredTransaction, pruneLimits, tooMany };
