"use strict";

const crypto = require("node:crypto");
const { FieldValue } = require("firebase-admin/firestore");
const { requireValue: check } = require("./workspace");
const { tooMany } = require("./limits");

function discussionActions({
  db,
  doc,
  query,
  value,
  member,
  isManager,
  fullAccount,
  expiredEvent,
  managesEvent,
  roster,
  profile,
  secret,
  transact,
  stamp,
  audit,
  hash,
}) {
  const box = (uid, kind) => doc("users", uid).collection(kind);
  const key = crypto.createHmac("sha256", secret).update("VolunteerHub feed cursors v1").digest();
  // Opaque cursors hide internal document names. They grant no access.
  function handle(scope, id) {
    const iv = crypto.randomBytes(12),
      cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(scope));
    return Buffer.concat([iv, cipher.update(id, "utf8"), cipher.final(), cipher.getAuthTag()]).toString(
      "base64url"
    );
  }
  function open(scope, input) {
    try {
      const bytes = Buffer.from(input, "base64url");
      const reader = crypto.createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      reader.setAAD(Buffer.from(scope));
      reader.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([reader.update(bytes.subarray(12, -16)), reader.final()]).toString();
    } catch {
      check(false, "Refresh the list and try again.", 400);
    }
  }
  async function page(tx, collection, q, { limit, cursor }, scope) {
    if (cursor) {
      const anchor = await tx.get(collection.doc(open(scope, cursor)));
      check(anchor.exists, "Refresh this list before loading more.", 409);
      q = q.startAfter(anchor);
    }
    const result = await tx.get(q.limit(limit + 1)),
      docs = result.docs.slice(0, limit);
    return { docs, cursor: result.size > limit ? handle(scope, docs.at(-1).id) : null };
  }
  const active = r =>
    r &&
    !r.guestEmail &&
    !r.guestName &&
    !String(r.userId).startsWith("guest_") &&
    ["registered", "waitlist"].includes(r.status);
  async function throttle(tx, key) {
    const ref = doc("broadcastLimits", key);
    if ((await value(ref, tx))?.at.toMillis() > Date.now() - 60000) tooMany();
    tx.set(ref, { at: stamp() });
  }
  async function postClubAnnouncement({ clubId, body, requestId }, a, tx) {
    const club = await value(doc("clubs", clubId), tx);
    check(
      club &&
        club.visibility === "private" &&
        (await isManager(club, a, tx)) &&
        (await member(clubId, a.id, tx)),
      "Only current club managers can send announcements.",
      403
    );
    const id = hash(a.id + ":" + requestId),
      ref = doc("clubs", clubId).collection("announcements").doc(id);
    const prior = await value(ref, tx);
    if (prior) {
      check(prior.body === body, "This announcement already exists.", 409);
      return { id };
    }
    const members = await tx.get(query("memberships", "clubId", clubId).select("userId").limit(241));
    check(members.size <= 240, "This club exceeds the delivery limit.", 409);
    await throttle(tx, "club-" + clubId);
    const message = {
      id,
      clubId,
      clubName: club.name,
      body,
      from: a.name,
      at: new Date().toISOString(),
      createdAt: stamp(),
    };
    tx.create(ref, message);
    // One atomic chunk. 240 members × two writes plus message, limit and audit.
    for (const row of members.docs) {
      const uid = row.get("userId");
      tx.create(box(uid, "clubMail").doc(id), { ...message, read: false });
      tx.update(row.ref, { unread: FieldValue.increment(1) });
    }
    audit(tx, a, clubId, "postClubAnnouncement", id);
    return { id };
  }
  // Removing and later re-adding someone starts a new membership. Do not
  // expose old messages or decrement the new membership's unread count for them.
  const delivered = (membership, message) =>
    membership?.exists &&
    (!membership.get("createdAt") ||
      membership.get("createdAt").valueOf() <= message.get("createdAt").valueOf());
  async function clubAnnouncementList(d, a, tx) {
    const mail = box(a.id, "clubMail");
    const { docs, cursor } = await page(tx, mail, mail.orderBy("createdAt", "desc"), d, "mail:" + a.id);
    const clubs = [...new Set(docs.map(r => r.get("clubId")))];
    const memberships = clubs.length
      ? await tx.getAll(...clubs.map(id => doc("memberships", id + "_" + a.id)))
      : [];
    const current = new Map(memberships.map((r, i) => [clubs[i], r]));
    return { cursor, items: docs.filter(r => delivered(current.get(r.get("clubId")), r)).map(r => r.data()) };
  }
  async function postAnnouncement(d, a, tx) {
    const { id, audience } = d;
    const ref = doc("announcements", id),
      prior = await value(ref, tx);
    if (prior) {
      check(
        prior.authorId === a.id && Object.keys(d).every(k => d[k] === prior[k]),
        "This announcement already exists.",
        409
      );
      return { id };
    }
    const event = await value(doc("events", audience), tx);
    check(event && !event.sample && (await managesEvent(event, a, tx)), "Choose an event you manage.", 403);
    check(!expiredEvent(event), "This event has ended.", 409);
    const recipients = [...new Set((await roster(tx, event.id)).filter(active).map(row => row.userId))];
    check(
      recipients.length,
      "There are no volunteers with accounts signed up or waitlisted for this event.",
      409
    );
    await throttle(tx, event.clubId ? "club-" + event.clubId : "org-" + audience);
    const record = {
      ...d,
      eventTitle: event.title,
      senderName: a.name,
      recipientCount: recipients.length,
      authorId: a.id,
      at: new Date().toISOString(),
      createdAt: stamp(),
    };
    tx.create(ref, record);
    tx.create(doc("announcementTargets", id), { recipients });
    for (const uid of recipients) tx.create(box(uid, "eventMail").doc(String(id)), record);
    audit(tx, a, event.clubId, "postAnnouncement", id);
    return { id };
  }
  async function deleteAnnouncement({ id }, a, tx) {
    const ref = doc("announcements", id),
      message = await value(ref, tx);
    check(message && (a.admin || message.authorId === a.id), "You cannot remove this announcement.", 403);
    const target = doc("announcementTargets", id),
      recipients = (await value(target, tx))?.recipients || [];
    for (const uid of recipients) tx.delete(box(uid, "eventMail").doc(String(id)));
    tx.delete(target);
    tx.delete(ref);
    audit(tx, a, null, "deleteAnnouncement", id);
  }
  async function readInbox(d, a, tx) {
    const refs = [...new Set(d.notices)].map(id => doc("notices", id));
    const mail = [...new Set(d.clubs)].map(id => box(a.id, "clubMail").doc(id));
    const docs = refs.length + mail.length ? await tx.getAll(...refs, ...mail) : [];
    const user = d.announcements.length && (await profile(a.id, tx));
    const clubs = [
      ...new Set(
        docs
          .slice(refs.length)
          .filter(r => r.exists && !r.get("read"))
          .map(r => r.get("clubId"))
      ),
    ];
    const members = clubs.length
      ? await tx.getAll(...clubs.map(id => doc("memberships", id + "_" + a.id)))
      : [];
    const current = new Map(members.map((r, i) => [clubs[i], r]));
    const byClub = new Map();
    for (const row of docs) {
      if (!row.exists || row.get("read")) continue;
      if (row.ref.parent.id === "notices")
        check(row.get("userId") === a.id, "This notice is unavailable.", 403);
      else {
        const id = row.get("clubId");
        if (!delivered(current.get(id), row)) continue;
        byClub.set(id, (byClub.get(id) || 0) + 1);
      }
      tx.update(row.ref, { read: true });
    }
    for (const [clubId, n] of byClub) {
      const member = current.get(clubId);
      tx.update(member.ref, { unread: Math.max(0, (member.get("unread") || 0) - n) });
    }
    if (d.announcements.length) {
      tx.update(doc("users", a.id), {
        reads: [...new Set([...(user.reads || []), ...d.announcements])].slice(-1000),
      });
    }
  }
  async function history(d, a, tx) {
    check(
      d.clubId ? await isManager(await value(doc("clubs", d.clubId), tx), a, tx) : a.admin,
      "You cannot view this history.",
      403
    );
    const { docs, cursor } = await page(
      tx,
      db.collection("audit"),
      query("audit", "clubId", d.clubId).orderBy("createdAt", "desc"),
      d,
      "audit:" + d.clubId
    );
    return {
      cursor,
      items: docs.map(row => ({
        by: row.get("actorName"),
        action: row.get("action"),
        hours: row.get("hours"),
        at: row.get("createdAt").toDate().toISOString(),
      })),
    };
  }
  const actions = {
    clubAnnouncementList,
    postClubAnnouncement,
    postAnnouncement,
    deleteAnnouncement,
    readInbox,
    audit: history,
  };
  return Object.fromEntries(
    Object.entries(actions).map(([name, fn]) => [
      name,
      (data, actor) => {
        fullAccount(actor);
        return transact(actor, async tx => (await fn(data, actor, tx)) ?? { ok: true });
      },
    ])
  );
}
module.exports = { discussionActions };
