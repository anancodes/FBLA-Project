"use strict";

const { FieldValue } = require("firebase-admin/firestore");
const { meteredTransaction } = require("./limits");

// The owner transaction has already removed the club and its access code.
// Each pass commits only complete record conversions. A retry can therefore
// start at the first remaining document, even after a serverless timeout.
async function cleanupPage(db, job) {
  return meteredTransaction(db, async tx => {
    const task = (await tx.get(job)).data();
    if (!task) return true;
    const { clubId, contact } = task;
    const club = db.doc("clubs/" + clubId);
    if ((await tx.get(club)).exists) throw new Error("Club cleanup conflict");
    const owned = name => db.collection(name).where("clubId", "==", clubId);
    const page = async (q, n) => (await tx.get(q.limit(n))).docs;
    const remove = async (q, n) => {
      const rows = await page(q.select(), n);
      for (const row of rows) tx.delete(row.ref);
      return rows.length === n;
    };

    // Work on small groups of shifts. Include cancelled shifts, which the
    // event deletion endpoint moved to eventDeletions before club closure.
    const active = await page(owned("events"), 20);
    const events = active.length
      ? active
      : await page(db.collection("eventDeletions").where("event.clubId", "==", clubId), 20);
    if (events.length) {
      const byId = new Map(
        events.map(row => {
          const event = active.length ? row.data() : row.get("event");
          return [event.id, event];
        })
      );
      const ids = [...byId.keys()];
      const related = name => db.collection(name).where("eventId", "in", ids);
      const records = await page(related("regs"), 160);
      for (const row of records) {
        const { id, userId, hours, status, eventId, guestEmail, guestName } = row.data();
        if (status === "attended" && !guestEmail && !guestName && !String(userId).startsWith("guest_")) {
          const { title, date, start, end, location, category } = byId.get(eventId);
          // No eventId, clubId or roster contact information. Only the
          // volunteer's own registration query can retrieve this receipt.
          tx.set(row.ref, {
            id: id ?? row.id,
            userId,
            status,
            hours,
            serviceEvent: {
              title,
              date,
              start,
              end,
              location: location || "",
              category: category || "Other",
              serviceContact: contact,
            },
          });
        } else tx.delete(row.ref);
      }
      if (records.length === 160) return false;
      const messages = await page(db.collection("announcements").where("audience", "in", ids.map(String)), 1);
      if (messages.length) {
        const message = messages[0],
          targets = db.doc("announcementTargets/" + message.id);
        const recipients = (await tx.get(targets)).get("recipients") || [];
        for (const uid of recipients) tx.delete(db.doc("users/" + uid + "/eventMail/" + message.id));
        tx.delete(targets);
        tx.delete(message.ref);
        return false;
      }
      if (await remove(related("workspaceLinks"), 100)) return false;
      for (const row of events) {
        tx.delete(db.doc("eventLinks/" + row.id));
        if (active.length) tx.delete(row.ref);
        // Block ID reuse without retaining event contents.
        tx.set(db.doc("eventDeletions/" + row.id), { deletedAt: FieldValue.serverTimestamp() });
      }
      return false;
    }

    const logs = await page(owned("hourLogs"), 100);
    for (const row of logs) {
      const entry = row.data();
      if (entry.status !== "approved") tx.delete(row.ref);
      else
        tx.set(row.ref, {
          id: entry.id ?? row.id,
          userId: entry.userId,
          status: "approved",
          hours: entry.hours,
          date: entry.date,
          place: entry.place || entry.activity || "Service",
          serviceContact: contact,
        });
    }
    if (logs.length === 100) return false;
    const posts = club.collection("announcements");
    const hasMail = (await page(posts.select(), 1)).length > 0;
    for (const name of ["memberships", "removedMemberships"]) {
      if (!hasMail) {
        if (await remove(owned(name), 80)) return false;
        continue;
      }
      // Nested mailboxes require a user path. Limit the number per pass,
      // including members who left before the club closed.
      const members = await page(owned(name).select("userId"), 12);
      for (const member of members) {
        const box = db.collection("users/" + member.get("userId") + "/clubMail");
        if (await remove(box.where("clubId", "==", clubId), 16)) return false;
        tx.delete(member.ref);
      }
      if (members.length) return false;
    }
    if ((await remove(posts, 60)) || (await remove(owned("clubTotals"), 80))) return false;
    const notices = await page(owned("notices"), 60);
    for (const row of notices) {
      if (row.id.startsWith("cancelled-")) tx.update(row.ref, { clubId: null });
      else tx.delete(row.ref);
    }
    if (notices.length === 60) return false;
    tx.delete(db.doc("broadcastLimits/club-" + clubId));
    tx.delete(job);
    return true;
  });
}

async function finishClubCleanup(db, job, maxPages = 8) {
  for (let n = 0; n < maxPages; n++) if (await cleanupPage(db, job)) return true;
  return false;
}
async function resumeClubCleanup(db) {
  const jobs = await db.collection("clubCleanup").limit(5).get();
  let failure;
  for (const job of jobs.docs) {
    try {
      await finishClubCleanup(db, job.ref, 12);
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw failure;
}

module.exports = { finishClubCleanup, resumeClubCleanup };
