"use strict";

const { createHash, randomBytes } = require("node:crypto");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const { schemas } = require("./schema");
const { consume, meteredTransaction } = require("./limits");
const { windowLimit } = require("./guard");
const waitlistLimit = 50;
const holdsSpot = new Set(["registered", "attended", "no-show"]);
const hash = value => createHash("sha256").update(value).digest("hex");
const token = () => randomBytes(24).toString("hex");
const { serviceTime, shiftInstant, plusDays, duration } = require("../volunteerhub-web/vh-web/js/shift-time");
const day = () => serviceTime().slice(0, 10);
const expiredEvent = event => shiftInstant(event.date, event.end) <= Date.now();
const rules = require("../volunteerhub-web/vh-web/js/input-rules");
const validId = id => Number.isSafeInteger(id) && id > 0;
const validUid = id => typeof id === "string" && /^[\w-]{1,128}$/.test(id);
const requireValue = (ok, message, status = 400) => {
  if (!ok) throw Object.assign(new Error(message), { status, public: true });
};
const validDay = v =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v || "") &&
  Number.isFinite(Date.parse(v + "T00:00Z")) &&
  new Date(v + "T00:00Z").toISOString().slice(0, 10) === v;
function text(value, min, max, label, multiline = false) {
  const clean = typeof value === "string" ? value.trim() : "";
  const controls = multiline ? rules.bodyControls : rules.lineControls;
  requireValue(
    (value == null || typeof value === "string") &&
      clean.length >= min &&
      clean.length <= max &&
      !controls.test(clean),
    label
  );
  return clean;
}
function email(value, optional = false) {
  const normalized = text(
    value,
    optional ? 0 : 3,
    rules.emailLimit,
    "Enter a valid email address."
  ).toLowerCase();
  requireValue((optional && !normalized) || rules.email.test(normalized), "Enter a valid email address.");
  return normalized;
}

function workspace(db, { secret } = {}) {
  const limit = windowLimit();
  const doc = (collection, id) => db.collection(collection).doc(String(id));
  const query = (collection, key, value) => db.collection(collection).where(key, "==", value);
  // Attach refs for transactional writes. API responses use explicit field
  // lists so internal paths and private roster fields stay on the server.
  const list = snapshot => snapshot.docs.map(s => ({ ...s.data(), ref: s.ref }));
  const value = async (ref, tx) => (await (tx ? tx.get(ref) : ref.get())).data();
  const member = (id, uid, tx) => value(doc("memberships", id + "_" + uid), tx);
  const profile = (uid, tx) => value(doc("users", uid), tx);
  const orgManager = p =>
    !!p && !p.guest && (p.admin || ((p.organizer || p.role === "coordinator") && p.verified));
  const isManager = async (club, actor, tx) =>
    !!club &&
    !club.archived &&
    !!actor &&
    !actor.guest &&
    (actor.admin || club.createdBy === actor.id || (await member(club.id, actor.id, tx))?.role === "officer");
  const canManageOwnership = (club, actor) =>
    !!club && !!actor && !actor.guest && (actor.admin || club.createdBy === actor.id);
  const managesEvent = async (event, actor, tx) =>
    event.clubId
      ? isManager(await value(doc("clubs", event.clubId), tx), actor, tx)
      : orgManager(actor) && (actor.admin || event.postedBy === actor.id);
  const authenticated = actor => requireValue(actor, "Sign in to continue.", 401);
  const fullAccount = actor => {
    authenticated(actor);
    requireValue(!actor.guest, "Use a verified account for this action.", 403);
  };
  const eventDoc = id => {
    requireValue(validId(id), "Choose a valid event.");
    return doc("events", id);
  };

  async function actorFor(req, action) {
    const bearer = req.get("authorization");
    if (!bearer) return null;
    requireValue(/^Bearer \S+$/.test(bearer), "Sign in again to continue.", 401);
    let auth;
    try {
      auth = await getAuth().verifyIdToken(bearer.slice(7), true);
    } catch {
      requireValue(false, "Sign in again to continue.", 401);
    }
    const verification = ["verificationStatus", "sendVerificationCode", "verifyEmailCode"].includes(action);
    requireValue(
      ((verification || action === "createProfile") && auth.email) ||
        auth.email_verified ||
        auth.firebase?.sign_in_provider === "anonymous",
      "Verify your email to continue.",
      403
    );
    requireValue(validUid(auth.uid), "Invalid account.", 403);
    requireValue(limit(auth.uid, 90), "Too many requests. Wait one minute and try again.", 429);
    if (action === "createProfile") return { id: auth.uid, verifiedEmail: email(auth.email), creating: true };
    const p = await profile(auth.uid);
    requireValue(
      p &&
        p.id === auth.uid &&
        (!auth.firebase || auth.firebase.sign_in_provider !== "anonymous" || p.guest === true),
      "Finish setting up your profile first.",
      403
    );
    if (verification) {
      requireValue(
        auth.email && auth.firebase?.sign_in_provider !== "anonymous",
        "Sign in with an email address to continue.",
        403
      );
      return { id: auth.uid, verifiedEmail: email(auth.email) };
    }
    requireValue(
      !p.guest ||
        action === "upgradeGuest" ||
        action === "saveProfile" ||
        action === "deleteCheck" ||
        action === "deleteProfile",
      "Verify your email first.",
      403
    );
    return { ...p, id: auth.uid, authTime: auth.auth_time, verifiedEmail: auth.email || "" };
  }

  async function activeClubCount(tx, uid) {
    const count = (await tx.get(doc("clubQuotas", uid))).get("activeCount");
    if (Number.isInteger(count) && count >= 0) return count;
    const owned = await tx.get(query("clubs", "createdBy", uid).limit(101));
    requireValue(owned.size <= 100, "Ask an administrator to reconcile this account.", 409);
    return owned.docs.filter(club => !club.get("archived")).length;
  }

  async function createClub(input, actor) {
    fullAccount(actor);
    requireValue(validId(input.id), "Invalid club ID.");
    const name = text(input.name, 2, 80, "Enter a club name from 2 to 80 characters.");
    const about = text(input.about, 20, 1000, "Enter a description from 20 to 1,000 characters.", true);
    const contact = email(input.contact);
    const short = text(input.short, 2, 6, "Use 2–6 letters or numbers for the short name.").toUpperCase();
    requireValue(/^[A-Z0-9]{2,6}$/.test(short), "Use 2–6 letters or numbers for the short name.");
    requireValue(["private", "public"].includes(input.visibility), "Choose a club type.");
    let req = null;
    if (input.req != null) {
      requireValue(input.visibility === "private", "Only private clubs have member hour requirements.");
      requireValue(typeof input.req === "object" && !Array.isArray(input.req), "Invalid hour settings.");
      const { hours, label, start, end, alertGap } = input.req;
      requireValue(
        typeof hours === "number" &&
          hours >= 0.25 &&
          hours <= 500 &&
          validDay(start) &&
          validDay(end) &&
          end > start &&
          (alertGap === undefined ||
            (typeof alertGap === "number" &&
              Number.isInteger(alertGap * 4) &&
              alertGap >= 0.25 &&
              alertGap <= hours)),
        "Check the club's service-hour settings."
      );
      req = {
        hours,
        label: text(label, 2, 30, "Enter a term name."),
        start,
        end,
        ...(alertGap === undefined ? {} : { alertGap }),
      };
    }
    const id = input.id;
    const lock = doc("clubQuotas", actor.id);
    const code =
      input.visibility === "private" ? short + "-" + randomBytes(6).toString("hex").toUpperCase() : null;
    await transact(
      actor,
      async tx => {
        const existing = await tx.get(doc("clubs", id));
        if (existing.exists) {
          requireValue(existing.get("createdBy") === actor.id, "Try creating this club again.", 409);
          return;
        }

        requireValue(
          !(await tx.get(doc("clubDeletions", id))).exists,
          "This club was deleted. Create a new club instead.",
          409
        );
        const count = await activeClubCount(tx, actor.id);
        requireValue(count < 5, "You can have up to five active clubs you created.", 409);
        tx.set(lock, { activeCount: count + 1, updatedAt: FieldValue.serverTimestamp() });
        tx.create(doc("clubs", id), {
          id,
          name,
          about,
          short,
          contact,
          visibility: input.visibility,
          req,
          createdBy: actor.id,
          createdAt: stamp(),
          memberCount: 1,
          totalHours: 0,
        });
        tx.create(doc("memberships", id + "_" + actor.id), {
          id: id + "_" + actor.id,
          clubId: id,
          userId: actor.id,
          role: "owner",
          name: actor.name,
          email: actor.email,
          joinedAt: day(),
          createdAt: stamp(),
        });
        if (code) {
          tx.create(doc("clubSecrets", id), { code });
          tx.create(doc("joinCodes", code), { clubId: id });
        }
      },
      { maxAttempts: 8 }
    );
    return { id };
  }

  async function archiveClub({ clubId, name, confirm }, actor) {
    fullAccount(actor);
    requireValue(confirm === true, "Confirm permanent club deletion.");
    const job = doc("clubCleanup", clubId),
      deletion = doc("clubDeletions", clubId);
    const receipt = hash(JSON.stringify([actor.id, clubId, name]));
    await transact(actor, async tx => {
      const ref = doc("clubs", clubId),
        club = await value(ref, tx);
      if (!club) {
        requireValue((await value(deletion, tx))?.receipt === receipt, "This club is unavailable.", 404);
        return;
      }
      requireValue(club.createdBy === actor.id, "Only the club owner can delete this club.", 403);
      requireValue(name === club.name, "Type the current club name exactly as shown.", 409);
      const pending = query("hourLogs", "clubId", clubId).where("status", "==", "pending");
      const shifts = query("events", "clubId", clubId);
      const today = day();
      const [requests, future, current] = await Promise.all([
        tx.get(pending.select().limit(1)),
        tx.get(shifts.where("date", ">", today).select().limit(1)),
        tx.get(shifts.where("date", "==", today).select("date", "end").limit(101)),
      ]);
      requireValue(requests.empty, "Resolve all pending hour requests before deleting this club.", 409);
      requireValue(
        future.empty && current.size <= 100 && current.docs.every(d => expiredEvent(d.data())),
        "Cancel upcoming shifts and let any active shifts finish before deleting this club.",
        409
      );
      const secretRef = doc("clubSecrets", clubId),
        code = (await value(secretRef, tx))?.code;
      if (code && (await value(doc("joinCodes", code), tx))?.clubId === clubId)
        tx.delete(doc("joinCodes", code));
      if (!club.archived) {
        const count = await activeClubCount(tx, actor.id);
        tx.set(doc("clubQuotas", actor.id), { activeCount: Math.max(0, count - 1), updatedAt: stamp() });
      }
      tx.delete(secretRef);
      tx.delete(ref);
      tx.create(deletion, { receipt, deletedAt: stamp() });
      tx.create(job, { clubId, contact: club.contact || "", createdAt: stamp() });
      audit(tx, actor, clubId, "deleteClub", clubId);
    });
    // The transaction is irreversible. Never report it as a failed deletion
    // if a quota or timeout defers the remaining work to maintenance.
    try {
      const done = await require("./club-cleanup").finishClubCleanup(db, job);
      return { ok: true, cleanupPending: !done };
    } catch {
      console.warn("Club cleanup deferred to maintenance");
      return { ok: true, cleanupPending: true };
    }
  }

  async function creditClubHours({ id, clubId, userId, date, hours, activity }, actor) {
    fullAccount(actor);
    requireValue(
      validId(id) && validId(clubId) && validUid(userId) && userId !== actor.id,
      "Choose another club member."
    );
    const today = day();
    requireValue(
      validDay(date) && date <= today && date >= plusDays(today, -365),
      "Choose a service date within the past year."
    );
    requireValue(
      typeof hours === "number" && hours >= 0.25 && hours <= 24 && Number.isInteger(hours * 4),
      "Enter 0.25 to 24 hours in quarter-hour increments."
    );
    const description = text(activity, 10, 400, "Describe the service in 10 to 400 characters.", true);
    const ref = doc("hourLogs", id);
    return transact(actor, async tx => {
      const club = await value(doc("clubs", clubId), tx);
      requireValue(
        club && club.visibility !== "public" && !club.archived && (await isManager(club, actor, tx)),
        "Only active club managers can add hours.",
        403
      );
      const recipient = await member(clubId, userId, tx);
      requireValue(recipient, "This person is no longer a member of the club.", 404);
      const previous = await value(ref, tx);
      if (previous) {
        requireValue(
          previous.creditedBy === actor.id &&
            previous.clubId === clubId &&
            previous.userId === userId &&
            previous.hours === hours &&
            previous.date === date &&
            previous.activity === description,
          "This hour entry already exists.",
          409
        );
        return { ok: true };
      }
      const at = new Date().toISOString(),
        noticeId = "club-credit-" + id;
      const record = {
        id,
        clubId,
        userId,
        name: recipient.name,
        date,
        hours,
        place: club.name,
        activity: description,
        supervisor: actor.name,
        contact: club.contact || "",
        status: "approved",
        at,
        source: "coordinator",
        creditedBy: actor.id,
        reviewedBy: actor.name,
        reviewedAt: today,
      };
      tx.create(ref, { ...record, createdAt: stamp() });
      tally(tx, clubId, userId, hours);
      audit(tx, actor, clubId, "creditClubHours", id, hours);
      tx.create(doc("notices", noticeId), {
        id: noticeId,
        userId,
        clubId,
        read: false,
        at,
        text: `${club.name} added ${hours} approved hours for ${description}`.slice(0, 1000),
      });
      return { ok: true };
    });
  }

  async function reviewHours({ id, status, note }, actor) {
    fullAccount(actor);
    requireValue(
      validId(id) && ["approved", "rejected"].includes(status),
      "Choose an hour entry and decision."
    );
    const reason = text(
      note,
      status === "rejected" ? 5 : 0,
      240,
      "Enter a reason from 5 to 240 characters.",
      true
    );
    return transact(actor, async tx => {
      const ref = doc("hourLogs", id),
        entry = await value(ref, tx);
      requireValue(entry && entry.userId !== actor.id, "Choose someone else’s hour entry.", 403);
      const club = await value(doc("clubs", entry.clubId), tx);
      requireValue(
        club && club.visibility !== "public" && !club.archived && (await isManager(club, actor, tx)),
        "Only this club’s managers can review hours.",
        403
      );
      if (entry.status !== "pending") {
        requireValue(
          entry.status === status && entry.reviewerId === actor.id && entry.note === reason,
          "This entry was already reviewed.",
          409
        );
        return { ok: true };
      }
      requireValue(
        status !== "approved" || (await member(club.id, entry.userId, tx)),
        "This volunteer has left the club.",
        409
      );
      if (status === "approved") tally(tx, club.id, entry.userId, entry.hours);
      applyHourReview(tx, actor, club, { ...entry, id }, status, reason);
      return { ok: true };
    });
  }

  function applyHourReview(tx, actor, club, entry, status, note) {
    const approved = status === "approved",
      id = entry.id;
    audit(tx, actor, club.id, "reviewHours", id, approved ? entry.hours : 0);
    tx.update(doc("hourLogs", id), {
      status,
      updatedAt: stamp(),
      reviewerId: actor.id,
      reviewedBy: actor.name,
      reviewedAt: day(),
      note,
    });
    const key = "log-" + id + "-" + status;
    const message =
      club.name +
      (approved ? " approved " : " declined ") +
      entry.hours +
      " hours at " +
      entry.place +
      (note ? ". " + note : ".");
    tx.create(doc("notices", key), {
      id: key,
      userId: entry.userId,
      clubId: club.id,
      read: false,
      at: new Date().toISOString(),
      text: message,
    });
  }

  async function approveHourBatch({ clubId, ids }, actor) {
    fullAccount(actor);
    return transact(actor, async tx => {
      const club = await value(doc("clubs", clubId), tx);
      requireValue(
        club && club.visibility !== "public" && !club.archived && (await isManager(club, actor, tx)),
        "Only this club’s managers can approve hours.",
        403
      );
      const entries = await tx.getAll(...[...new Set(ids)].map(id => doc("hourLogs", id)));
      const pending = [],
        totals = new Map();
      for (const snapshot of entries) {
        const entry = snapshot.data();
        requireValue(entry && entry.clubId === clubId, "The queue changed. Review the entries again.", 409);
        requireValue(entry.userId !== actor.id, "Another officer must review your own hours.", 403);
        if (entry.status === "approved" && entry.reviewerId === actor.id) continue;
        requireValue(entry.status === "pending", "The queue changed. Review the entries again.", 409);
        requireValue(
          Number.isFinite(entry.hours) && entry.hours > 0 && entry.hours <= 24,
          "An entry has invalid hours.",
          409
        );
        pending.push({ ...entry, id: Number(snapshot.id) });
        totals.set(entry.userId, (totals.get(entry.userId) || 0) + entry.hours);
      }
      const memberships = totals.size
        ? await tx.getAll(...[...totals.keys()].map(uid => doc("memberships", clubId + "_" + uid)))
        : [];
      requireValue(
        memberships.every(row => row.exists),
        "A volunteer left the club. Review the queue again.",
        409
      );
      for (const entry of pending) applyHourReview(tx, actor, club, entry, "approved", "");
      for (const [uid, hours] of totals) tally(tx, clubId, uid, hours);
      return { approved: pending.length };
    });
  }

  async function createLink({ eventId }, actor) {
    fullAccount(actor);
    const nonce = token();
    return transact(actor, async tx => {
      const event = await value(eventDoc(eventId), tx);
      requireValue(event && (await managesEvent(event, actor, tx)), "You can share events you manage.", 403);
      requireValue(!expiredEvent(event), "This event has ended.", 409);
      const club = event.clubId && (await value(doc("clubs", event.clubId), tx));
      requireValue(!club?.archived, "This club is unavailable.", 409);
      const pointer = doc("eventLinks", eventId),
        existing = await value(pointer, tx);
      const makeCode = seed =>
        require("node:crypto")
          .createHmac("sha256", secret)
          .update("link:" + eventId + ":" + seed)
          .digest("hex")
          .slice(0, 48);
      const code = makeCode(nonce),
        ref = doc("workspaceLinks", hash(code));
      const previous = existing?.digest && (await value(doc("workspaceLinks", existing.digest), tx));
      if (
        previous &&
        !previous.revoked &&
        previous.expiresAt.toMillis() > Date.now() &&
        (await managesEvent(event, await profile(previous.createdBy, tx), tx)) &&
        hash(makeCode(existing.nonce)) === existing.digest
      )
        return { code: makeCode(existing.nonce) };
      if (previous && !previous.revoked) tx.update(doc("workspaceLinks", existing.digest), { revoked: true });
      tx.set(pointer, { nonce, digest: hash(code) });
      tx.create(ref, {
        kind: "event",
        eventId,
        createdBy: actor.id,
        expiresAt: Timestamp.fromMillis(Date.now() + 365 * 86400000),
      });
      return { code };
    });
  }

  async function addOfficer({ clubId, address }, actor) {
    fullAccount(actor);
    requireValue(validId(clubId), "Choose a club.");
    const clubRef = doc("clubs", clubId);
    const club = await value(clubRef);
    requireValue(
      club && !club.archived && canManageOwnership(club, actor),
      "Only the club owner can add officers.",
      403
    );
    const addressToAdd = email(address);
    const missing = "This email isn’t associated with a Altruit account.";
    let account;
    try {
      account = await getAuth().getUserByEmail(addressToAdd);
    } catch (error) {
      if (error.code !== "auth/user-not-found") throw error;
      requireValue(false, missing, 404);
    }
    return transact(actor, async tx => {
      const latest = await value(clubRef, tx);
      requireValue(
        latest && !latest.archived && canManageOwnership(latest, actor),
        "Only the club owner can add officers.",
        403
      );
      const user = await profile(account.uid, tx);
      requireValue(
        user &&
          !user.guest &&
          !account.disabled &&
          account.emailVerified &&
          user.email?.toLowerCase() === addressToAdd,
        missing,
        404
      );
      requireValue(latest.createdBy !== account.uid, "This account already owns the club.", 409);
      const id = clubId + "_" + account.uid;
      const existing = await member(clubId, account.uid, tx);
      requireValue(existing || latest.memberCount < 240, "The club has reached its member limit.", 409);
      if (existing?.role !== "officer")
        tx.set(doc("memberships", id), {
          id,
          clubId,
          userId: account.uid,
          role: "officer",
          name: user.name,
          email: user.email,
          unread: existing?.unread || 0,
          joinedAt: existing?.joinedAt || day(),
          createdAt: existing?.createdAt || stamp(),
        });
      if (!existing) tx.update(clubRef, { memberCount: FieldValue.increment(1) });
      if (existing?.role !== "officer") audit(tx, actor, clubId, "addOfficer", id);
      return { name: user.name };
    });
  }

  async function readLink({ code }, kind, tx) {
    requireValue(typeof code === "string" && /^[0-9a-f]{48}$/.test(code), "This link is incomplete.", 404);
    const link = await value(doc("workspaceLinks", hash(code)), tx);
    requireValue(
      link?.kind === kind && !link.revoked && link.expiresAt.toMillis() > Date.now(),
      "This link has expired or was turned off.",
      404
    );
    return link;
  }

  async function revokeLink({ code }, actor) {
    fullAccount(actor);
    requireValue(typeof code === "string" && /^[0-9a-f]{48}$/.test(code), "This link is incomplete.");
    const ref = doc("workspaceLinks", hash(code));
    return transact(actor, async tx => {
      const link = await value(ref, tx);
      const event = link?.kind === "event" && (await value(eventDoc(link.eventId), tx));
      requireValue(
        event && (await managesEvent(event, actor, tx)),
        "Only active event organizers can revoke a link.",
        403
      );
      tx.update(ref, { revoked: true });
      return { ok: true };
    });
  }

  async function linkedEvent(input, tx) {
    const link = await readLink(input, "event", tx);
    requireValue(link && validId(link.eventId), "This event link has expired or was turned off.", 404);
    const event = await value(eventDoc(link.eventId), tx);
    const club = event?.clubId && (await value(doc("clubs", event.clubId), tx));
    requireValue(
      event && !event.sample && !expiredEvent(event) && !club?.archived,
      "This event is no longer accepting sign-ups.",
      404
    );
    requireValue(!event.clubId || club, "This club is unavailable.", 404);
    const valid = await managesEvent(event, await profile(link.createdBy, tx), tx);
    requireValue(valid, "This invitation is unavailable.", 404);
    return event;
  }

  async function eventPreview(input) {
    const event = await linkedEvent(input);
    const { title, date, start, end, location, desc, slots, registeredCount, bring, wear, minAge } = event;
    return {
      event: { title, date, start, end, location, desc, slots, registeredCount, bring, wear, minAge },
    };
  }

  // Only active rows count. A cancelled registration history must not amplify every request.
  const roster = async (tx, id) =>
    list(
      await tx.get(
        query("regs", "eventId", id)
          .where("status", "in", [...holdsSpot, "waitlist"])
          .limit(250)
      )
    );
  // Find overlapping events once per transaction, regardless of the number of candidates.
  // Scope this read to the event day so a member's entire history isn't retrieved.
  function conflictCheck(tx, event) {
    let overlaps;
    return async uid => {
      if (!overlaps) {
        const sameDay = await tx.get(
          query("events", "date", event.date).select("id", "start", "end").limit(301)
        );
        requireValue(sameDay.size <= 300, "Too many shifts to check this date. Contact your organizer.", 409);
        overlaps = list(sameDay)
          .filter(e => e.id !== event.id && e.start < event.end && event.start < e.end)
          .map(e => e.id);
      }
      for (let i = 0; i < overlaps.length; i += 30) {
        const booked = await tx.get(
          query("regs", "userId", uid)
            .where("status", "==", "registered")
            .where("eventId", "in", overlaps.slice(i, i + 30))
            .limit(1)
        );
        if (!booked.empty) return true;
      }
      return false;
    };
  }
  const firstInLine = (a, b) =>
    (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0) ||
    String(a.id).localeCompare(String(b.id));
  const waiters = records => records.filter(r => r.status === "waitlist").sort(firstInLine);
  const occupied = records => records.filter(r => holdsSpot.has(r.status)).length;
  async function promote(tx, event, records, conflict = conflictCheck(tx, event)) {
    let open = event.slots - occupied(records);
    const promoted = [];
    if (open <= 0 || expiredEvent(event) || !records.some(r => r.status === "waitlist")) return promoted;
    const club = event.clubId && (await value(doc("clubs", event.clubId), tx));
    if (event.clubId && (!club || club.archived)) return promoted;
    for (const record of waiters(records)) {
      if (open <= 0) break;
      if (!record.guestEmail) {
        await tx.get(doc("bookingLocks", record.userId));
        if (
          club &&
          club.visibility !== "public" &&
          !record.linked &&
          !(await member(club.id, record.userId, tx))
        )
          continue;
        if (await conflict(record.userId)) continue;
      }
      promoted.push(record);
      open--;
    }
    return promoted;
  }
  function applyPromotions(tx, event, promoted) {
    for (const r of promoted) {
      tx.update(r.ref, { status: "registered" });
      if (!r.guestEmail) {
        tx.set(doc("bookingLocks", r.userId), { updatedAt: FieldValue.serverTimestamp() });
        const id = "spot-" + r.id;
        tx.set(doc("notices", id), {
          id,
          userId: r.userId,
          clubId: event.clubId || null,
          text: "A spot opened up. You're signed up for " + event.title + " on " + event.date + ".",
          at: new Date().toISOString(),
          read: false,
        });
      }
    }
  }

  async function register(input, actor) {
    const viaLink = typeof input.code === "string",
      guest = !actor;
    if (guest) requireValue(viaLink, "Use an event link to sign up as a guest.", 403);
    else {
      authenticated(actor);
      requireValue(!input.name && !input.email, "Use the signed-in account for this booking.");
    }
    const comments = text(input.comments, 0, 500, "Use 500 characters or fewer for comments.", true);
    requireValue(!guest || input.ageConfirmed === true, "Confirm that you are at least 13 years old.");
    requireValue(!guest || (input.name && input.email), "Enter a name and email address.");
    const guestEmail = guest ? email(input.email) : "";
    const guestName = guest ? text(input.name, 2, 80, "Enter your full name.") : "";
    return transact(actor, async tx => {
      const event = viaLink ? await linkedEvent(input, tx) : await value(eventDoc(input.eventId), tx);
      requireValue(
        event && !event.sample && !expiredEvent(event),
        "This event is no longer accepting sign-ups.",
        404
      );
      const club = event.clubId && (await value(doc("clubs", event.clubId), tx));
      requireValue(
        (!event.clubId || (club && !club.archived)) &&
          (viaLink ||
            !event.clubId ||
            club?.visibility === "public" ||
            (await member(event.clubId, actor.id, tx))),
        "This event is private.",
        403
      );
      if (!event.clubId && !viaLink)
        requireValue(
          (await value(doc("organizers", event.postedBy), tx))?.verified ||
            orgManager(await profile(event.postedBy, tx)),
          "This organizer has not been verified.",
          403
        );
      const uid = guest ? "guest_" + hash(event.id + ":" + guestEmail).slice(0, 32) : actor.id;
      const lock = !guest && doc("bookingLocks", uid);
      if (lock) await tx.get(lock);
      const cached = Number.isInteger(event.registeredCount) && Number.isInteger(event.waitlistCount);
      const prior = await value(doc("regs", event.id + "_" + uid), tx);
      const records =
        !cached ||
        (event.waitlistCount && event.registeredCount < event.slots) ||
        prior?.status === "waitlist"
          ? await roster(tx, event.id)
          : null;
      const existing = prior?.status !== "cancelled" && prior;
      if (existing) {
        requireValue(
          existing.status === "registered" || existing.status === "waitlist",
          "You already have a record for this event.",
          409
        );
        return {
          status: existing.status,
          position:
            existing.status === "waitlist" ? waiters(records).findIndex(r => r.id === existing.id) + 1 : 0,
        };
      }
      const used = records ? occupied(records) : event.registeredCount;
      const waiting = records ? waiters(records).length : event.waitlistCount;
      requireValue(
        used < event.slots || waiting < waitlistLimit,
        "This shift and its waitlist are full.",
        409
      );
      const conflict = conflictCheck(tx, event);
      if (!guest)
        requireValue(!(await conflict(uid)), "This event overlaps another sign-up on your schedule.", 409);
      const promoted = records ? await promote(tx, event, records, conflict) : [];
      const count = used + promoted.length;
      const status = count < event.slots ? "registered" : "waitlist";
      const id = event.id + "_" + uid;
      tx.set(doc("regs", id), {
        id,
        userId: uid,
        eventId: event.id,
        status,
        hours: 0,
        comments,
        linked: viaLink,
        ...(guest
          ? { guestName, guestEmail, ageConfirmed: true }
          : {
              participantName: actor.name,
              participantEmail: actor.contactEmail || actor.email,
              participantPhone: actor.phone || "",
            }),
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.update(eventDoc(event.id), {
        registeredCount: count + Number(status === "registered"),
        waitlistCount: waiting - promoted.length + Number(status === "waitlist"),
        version: (event.version || 0) + 1,
      });
      if (lock) tx.set(lock, { updatedAt: FieldValue.serverTimestamp() });
      applyPromotions(tx, event, promoted);
      return { status, position: status === "waitlist" ? waiting - promoted.length + 1 : 0 };
    });
  }

  async function walkIn({ eventId, userId, hours }, actor) {
    fullAccount(actor);
    requireValue(validUid(userId) && userId !== actor.id, "Choose another volunteer.", 403);
    return transact(actor, async tx => {
      const event = await value(eventDoc(eventId), tx);
      requireValue(event && (await managesEvent(event, actor, tx)), "This roster is unavailable.", 403);
      const earned = duration(event);
      requireValue(
        event.date <= day() && hours === earned,
        "Review the event time before adding this volunteer.",
        409
      );
      if (event.clubId) {
        const club = await value(doc("clubs", event.clubId), tx);
        requireValue(
          club &&
            !club.archived &&
            (club.visibility === "public" ? orgManager(actor) : await member(club.id, userId, tx)),
          "Use the event signup link to add this volunteer.",
          403
        );
      }
      const user = await profile(userId, tx);
      requireValue(user, "This account is unavailable.", 404);
      const records = await roster(tx, eventId);
      const existing = records.find(r => r.userId === userId);
      if (existing?.status === "attended") return { ok: true };
      requireValue(
        !existing || existing.status === "waitlist",
        "Check this volunteer in on the roster.",
        409
      );
      const count = occupied(records);
      requireValue(count < event.slots, "The shift is full.", 409);
      const id = eventId + "_" + userId;
      tx.set(doc("regs", id), {
        id,
        userId,
        eventId,
        status: "attended",
        hours: earned,
        participantName: user.name,
        participantEmail: user.contactEmail || user.email || "",
        participantPhone: user.phone || "",
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.update(eventDoc(eventId), {
        registeredCount: count + 1,
        waitlistCount: waiters(records).length - Number(!!existing),
        version: (event.version || 0) + 1,
      });
      tally(tx, event.clubId, userId, earned);
      audit(tx, actor, event.clubId, "walkIn", id, earned);
      return { ok: true };
    });
  }

  async function cancel({ eventId, userId }, actor) {
    authenticated(actor);
    const removing = userId !== undefined;
    const uid = removing ? userId : actor.id;
    requireValue(validUid(uid), "Choose a volunteer.");
    return transact(actor, async tx => {
      const event = await value(eventDoc(eventId), tx);
      if (removing) {
        fullAccount(actor);
        requireValue(event && (await managesEvent(event, actor, tx)), "This roster is unavailable.", 403);
      } else requireValue(event && !expiredEvent(event), "This event has ended.", 409);
      const lock = doc("bookingLocks", uid);
      await tx.get(lock);
      const records = await roster(tx, eventId);
      const current = records.find(r => r.userId === uid && ["registered", "waitlist"].includes(r.status));
      if (!current) return { ok: true };
      const remaining = records.filter(r => r !== current);
      const promoted = await promote(tx, event, remaining);
      tx.update(current.ref, { status: "cancelled" });
      tx.set(lock, { updatedAt: FieldValue.serverTimestamp() });
      tx.update(eventDoc(eventId), {
        registeredCount: occupied(remaining) + promoted.length,
        waitlistCount: waiters(remaining).length - promoted.length,
        version: (event.version || 0) + 1,
      });
      if (removing) audit(tx, actor, event.clubId, "removeRegistrant", current.id);
      applyPromotions(tx, event, promoted);
      return { ok: true };
    });
  }

  async function positions({ eventIds }, actor) {
    authenticated(actor);
    requireValue(
      Array.isArray(eventIds) && eventIds.length <= 50 && eventIds.every(validId),
      "Invalid waitlist request."
    );
    const requested = new Set(eventIds);
    if (!requested.size) return {};
    const input = [...requested];
    return transact(actor, async tx => {
      const positions = {};
      for (let i = 0; i < input.length; i += 30) {
        const mine = await tx.get(
          query("regs", "userId", actor.id)
            .where("status", "==", "waitlist")
            .where("eventId", "in", input.slice(i, i + 30))
            .select("eventId")
            .limit(30)
        );
        const ids = mine.docs.map(r => r.get("eventId"));
        if (!ids.length) continue;
        const records = new Map(ids.map(id => [id, []]));
        const waiting = query("regs", "status", "waitlist")
          .where("eventId", "in", ids)
          .select("eventId", "createdAt", "userId", "id", "status");
        let anchor;
        for (let count = 0; count < ids.length * waitlistLimit; count += 100) {
          const page = await tx.get((anchor ? waiting.startAfter(anchor) : waiting).limit(100));
          for (const row of page.docs) records.get(row.get("eventId")).push(row.data());
          if (page.size < 100) break;
          anchor = page.docs.at(-1);
        }
        for (const [id, rows] of records)
          positions[id] = waiters(rows).findIndex(r => r.userId === actor.id) + 1;
      }
      return positions;
    });
  }

  async function myEvents({ eventIds }, actor) {
    authenticated(actor);
    const ids = [...new Set(eventIds)];
    return transact(actor, async tx => {
      const found = [];
      for (let i = 0; i < ids.length; i += 30) {
        const records = await tx.get(
          query("regs", "userId", actor.id)
            .where("eventId", "in", ids.slice(i, i + 30))
            .limit(30)
        );
        for (const r of records.docs) if (r.get("status") !== "cancelled") found.push(r.get("eventId"));
      }
      if (!found.length) return [];
      const events = await tx.getAll(...[...new Set(found)].map(eventDoc));
      return events
        .filter(d => d.exists && !d.get("sample"))
        .map(d => {
          const { signature, createdAt, updatedAt, ...data } = d.data();
          return data;
        });
    });
  }

  async function deleteEvent({ eventId }, actor) {
    fullAccount(actor);
    const ref = eventDoc(eventId),
      deletion = doc("eventDeletions", eventId);
    await transact(actor, async tx => {
      const event = await value(ref, tx);
      if (!event) {
        const previous = await value(deletion, tx);
        requireValue(previous?.removedBy === actor.id, "This event is unavailable.", 404);
        return;
      }
      requireValue(await managesEvent(event, actor, tx), "You can only delete events you manage.", 403);
      requireValue(!expiredEvent(event), "Past events cannot be deleted.", 409);
      const rows = await roster(tx, eventId);
      requireValue(!rows.some(r => r.status === "attended"), "An attended shift cannot be deleted.", 409);
      const at = new Date().toISOString();
      // Keep cancelled seats on the tombstone. Even a full 200 + 50 waitlist
      // fits because guests have no inbox and notices are limited to 200 seats.
      tx.create(deletion, { event, removedBy: actor.id, deletedAt: stamp() });
      for (const r of rows) {
        tx.update(r.ref, { status: "cancelled", deletedAt: stamp() });
        if (r.guestEmail || r.status === "waitlist") continue;
        const id = "cancelled-" + r.id;
        tx.set(doc("notices", id), {
          id,
          userId: r.userId,
          clubId: event.clubId || null,
          read: false,
          at,
          text: `The organizer cancelled ${event.title} on ${event.date}.`,
        });
      }
      audit(tx, actor, event.clubId, "deleteEvent", eventId);
      tx.delete(ref);
    });
    return { ok: true };
  }
  function transact(actor, fn, options) {
    return meteredTransaction(
      db,
      async tx => {
        if (actor && !actor.creating) {
          const current = await profile(actor.id, tx);
          requireValue(
            current &&
              [
                "id",
                "admin",
                "organizer",
                "role",
                "verified",
                "guest",
                "email",
                "name",
                "contactEmail",
                "phone",
              ].every(k => current[k] === actor[k]),
            "Your account changed. Refresh and try again.",
            403
          );
        }
        return fn(tx);
      },
      options
    );
  }
  const stamp = () => FieldValue.serverTimestamp();
  function audit(tx, actor, clubId, action, subject, hours = 0) {
    tx.create(db.collection("audit").doc(), {
      actor: actor.id,
      actorName: actor.name,
      clubId: clubId || null,
      action,
      subject: String(subject),
      hours,
      createdAt: stamp(),
    });
  }
  function tally(tx, clubId, uid, delta) {
    if (!clubId || !delta) return;
    tx.update(doc("clubs", clubId), { totalHours: FieldValue.increment(delta) });
    if (!uid.startsWith("guest_"))
      tx.set(
        doc("clubTotals", clubId + "_" + uid),
        { clubId, userId: uid, hours: FieldValue.increment(delta), updatedAt: stamp() },
        { merge: true }
      );
  }

  const context = {
    secret,
    db,
    doc,
    query,
    list,
    value,
    member,
    isManager,
    fullAccount,
    orgManager,
    managesEvent,
    roster,
    profile,
    transact,
    day,
    plusDays,
    stamp,
    audit,
    tally,
    expiredEvent,
    promote,
    applyPromotions,
    occupied,
    waiters,
    canManageOwnership,
    hash,
  };
  const { discussionActions } = require("./workspace-discussions");
  const operations = {
    ...require("./email-verification").emailVerification({ db, secret, check: requireValue }),
    ready: async () => ({ version: 1 }),
    createClub,
    archiveClub,
    creditClubHours,
    reviewHours,
    approveHourBatch,
    createLink,
    addOfficer,
    revokeLink,
    eventPreview,
    register,
    cancel,
    walkIn,
    positions,
    myEvents,
    deleteEvent,
    // Demo lookups expose only public map results. They cannot mint a location proof.
    async demoAddress({ query }) {
      return {
        items: await require("./address-lookup").addressSuggestions({
          db,
          actor: null,
          query,
          day,
          check: requireValue,
        }),
      };
    },
    async lookupEventAddress({ query, clubId }, actor) {
      fullAccount(actor);
      requireValue(
        orgManager(actor) || (clubId && (await isManager(await value(doc("clubs", clubId)), actor))),
        "Only event organizers and club managers can search for event addresses.",
        403
      );
      return {
        items: await require("./address-lookup").addressSuggestions({
          db,
          secret,
          actor,
          query,
          day,
          check: requireValue,
        }),
      };
    },
    ...discussionActions(context),
    ...require("./records")(context),
  };
  return {
    async request(req, res) {
      res.set("Cache-Control", "no-store");
      try {
        requireValue(req.method === "POST", "Use POST for this request.", 405);
        const action = req.path.replace(/^\/+|\/+$/g, "");
        requireValue(Object.hasOwn(operations, action), "Unknown action.", 404);
        const parsed = schemas[action].safeParse(req.body);
        if (!parsed.success) {
          const field = parsed.error.issues[0]?.path?.filter(p => /^[a-zA-Z]+$/.test(p)).join(" ");
          requireValue(
            false,
            field ? "Check the " + field + " field and try again." : "Check the fields and try again."
          );
        }
        const publicRead = ["eventPreview", "ready", "demoAddress"].includes(action);
        const actor = publicRead ? null : await actorFor(req, action);
        if (!publicRead && action !== "register") authenticated(actor);
        await consume(db, { ip: req.ip, uid: actor?.id, action, data: parsed.data, secret });
        res.json(await operations[action](parsed.data, actor));
      } catch (err) {
        if (!err.status) console.error("Altruit workspace request failed", err.code || err.name);
        if (err.status === 429 && !err.daily) res.set("Retry-After", "60");
        res
          .status(err.public ? err.status : 503)
          .json({ error: err.public ? err.message : "Altruit could not complete that request. Try again." });
      }
    },
  };
}

module.exports = { workspace, validId, validUid, requireValue, text, day, plusDays };
