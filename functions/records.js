"use strict";
const { FieldValue } = require("firebase-admin/firestore");
const { randomBytes } = require("node:crypto");
const { projection } = require("./directory");
const Pace = require("../volunteerhub-web/vh-web/js/pace");
const Address = require("../volunteerhub-web/vh-web/js/event-address");
const { verifiedPoint } = require("./address-lookup");
const schoolinksPDF = require("../volunteerhub-web/vh-web/js/schoolinks-pdf");
const { requireValue: check } = require("./workspace");
const { duration, maxShiftHours, scheduleLocked } = require("../volunteerhub-web/vh-web/js/shift-time");

module.exports = function records({
  db,
  doc,
  query,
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
  secret,
}) {
  function save(tx, p) {
    tx.set(doc("users", p.id), p);
    const entry = projection(p);
    if (entry && !p.guest) tx.set(doc("directory", p.id), entry);
    if (entry?.organizer) tx.set(doc("organizers", p.id), entry);
  }
  const manager = async (tx, actor, id, owner = false) => {
    const club = await value(doc("clubs", id), tx);
    check(
      club && !club.archived && (owner ? canManageOwnership(club, actor) : await isManager(club, actor, tx)),
      owner ? "Only the owner can change this club." : "Only a manager of this active club can do that.",
      403
    );
    return club;
  };
  async function hourReminderReview(tx, actor, clubId, date) {
    const club = await manager(tx, actor, clubId);
    check(club.visibility === "private" && club.req, "Set a term goal for this private club first.", 409);
    const { start, end, hours } = club.req;
    const threshold = club.req.alertGap ?? Pace.defaultGap(hours);
    if (date < start || date > end) return { club, date, threshold, rows: [] };
    const snapshot = async (source, cap) => {
      const result = await tx.get(source.limit(cap + 1));
      check(result.size <= cap, "This club has too many records to review reminders in one request.", 409);
      return result.docs.map(entry => entry.data());
    };
    const [members, events, logs] = await Promise.all([
      snapshot(query("memberships", "clubId", clubId).select("userId", "name", "role"), 240),
      snapshot(
        query("events", "clubId", clubId)
          .where("date", ">=", start)
          .where("date", "<=", date)
          .select("id", "clubId", "date"),
        150
      ),
      snapshot(
        query("hourLogs", "clubId", clubId).select("clubId", "userId", "date", "status", "hours"),
        1000
      ),
    ]);
    const regs = [];
    for (let i = 0; i < events.length; i += 30) {
      const ids = events.slice(i, i + 30).map(event => event.id);
      regs.push(
        ...(await snapshot(
          db
            .collection("regs")
            .where("eventId", "in", ids)
            .where("status", "==", "attended")
            .select("eventId", "userId", "status", "hours"),
          1000 - regs.length
        ))
      );
    }
    const rows = Pace.reminderCandidates(club, members, events, regs, logs, actor.id, date);
    const refs = rows.map(row =>
      doc("notices", "hour-reminder-" + hash(JSON.stringify([clubId, date, row.userId])))
    );
    const prior = refs.length ? await tx.getAll(...refs) : [];
    return {
      club,
      date,
      threshold,
      rows: rows
        .map((row, index) => ({ ...row, ref: refs[index] }))
        .filter((_, index) => !prior[index].exists),
    };
  }

  async function profileAction(action, data, actor, tx) {
    const ref = doc("users", actor.id),
      p = await value(ref, tx);
    if (action === "createProfile") {
      if (p) return p;
      const user = {
        ...data,
        id: actor.id,
        email: actor.verifiedEmail,
        guest: false,
        verified: false,
        reads: [],
        toured: false,
      };
      save(tx, { ...user, createdAt: stamp() });
      return user;
    }
    if (action === "deleteCheck" || action === "deleteProfile") {
      check(
        actor.guest || actor.authTime * 1000 >= Date.now() - 300000,
        "Sign in again before deleting your account.",
        401
      );
      const memberships = await tx.get(query("memberships", "userId", actor.id).limit(101));
      check(
        !actor.admin && memberships.size <= 100 && !memberships.docs.some(d => d.get("role") === "owner"),
        "Please contact an administrator about your club ownership or site permissions first.",
        409
      );
      const owned = await tx.get(query("events", "postedBy", actor.id).where("date", ">=", day()).limit(1));
      check(owned.empty, "Finish or cancel your upcoming events first.", 409);
      if (action === "deleteCheck") return { ok: true };
      // Club deletion removes its parent first. Its cleanup job still needs any
      // remaining membership to find the user's private mailbox. Leave that row
      // for the job instead of trying to update a missing parent.
      const refs = memberships.docs.map(row => doc("clubs", row.get("clubId")));
      const clubs = refs.length ? await tx.getAll(...refs) : [];
      for (const [i, club] of clubs.entries()) {
        if (!club.exists) continue;
        tx.delete(memberships.docs[i].ref);
        tx.update(club.ref, { memberCount: FieldValue.increment(-1) });
      }
      tx.delete(ref);
      tx.delete(doc("directory", actor.id));
      tx.delete(doc("organizers", actor.id));
      return { ok: true };
    }
    if (action === "upgradeGuest") {
      check(p.guest && actor.verifiedEmail, "Verify this email address first.", 403);
      save(tx, { ...p, guest: false, email: actor.verifiedEmail.toLowerCase(), updatedAt: stamp() });
    } else if (action === "finishTour") tx.update(ref, { toured: true, updatedAt: stamp() });
    else if (action === "requestOrganizer") {
      check(!p.organizer && !p.admin, "You already requested organizer access.", 409);
      save(tx, { ...p, organizer: true, verified: false, org: "Independent organizer", updatedAt: stamp() });
    } else if (action === "reviewOrganizer") {
      check(
        actor.admin && actor.id !== data.userId,
        "Only another site administrator can review an organizer.",
        403
      );
      const other = await profile(data.userId, tx);
      check(other?.organizer && !other.admin, "Choose an organizer request.", 409);
      save(tx, {
        ...other,
        verified: data.approve,
        verifiedAt: data.approve ? day() : "",
        updatedAt: stamp(),
      });
      audit(tx, actor, null, data.approve ? "approveOrganizer" : "revokeOrganizer", data.userId);
    } else save(tx, { ...p, ...data, updatedAt: stamp() });
    return { ok: true };
  }
  async function joinClub({ code }, actor, tx) {
    const clubId = (await value(doc("joinCodes", code), tx))?.clubId;
    const club = clubId && (await value(doc("clubs", clubId), tx));
    check(
      club &&
        !club.archived &&
        club.visibility === "private" &&
        (await value(doc("clubSecrets", clubId), tx))?.code === code,
      "This code is unavailable. Check it with the club.",
      404
    );
    const id = clubId + "_" + actor.id;
    if (!(await member(clubId, actor.id, tx))) {
      check(club.memberCount < 240, "The club has reached its member limit.", 409);
      tx.create(doc("memberships", id), {
        id,
        clubId,
        userId: actor.id,
        role: "member",
        name: actor.name,
        email: actor.email,
        joinedAt: day(),
        createdAt: stamp(),
      });
      tx.update(doc("clubs", clubId), { memberCount: FieldValue.increment(1) });
    }
    return { id: clubId, name: club.name };
  }
  async function rotateCode({ clubId }, actor, tx) {
    const club = await manager(tx, actor, clubId, true);
    check(club.visibility === "private", "Only private clubs use codes.");
    const ref = doc("clubSecrets", clubId),
      old = await value(ref, tx);
    const code = club.short + "-" + randomBytes(6).toString("hex").toUpperCase();
    if (old) tx.delete(doc("joinCodes", old.code));
    tx.create(doc("joinCodes", code), { clubId });
    tx.set(ref, { code });
    audit(tx, actor, clubId, "rotateCode", clubId);
  }
  async function removeMember({ clubId, userId }, actor, tx, demote = false) {
    const club = await value(doc("clubs", clubId), tx),
      m = await member(clubId, userId, tx);
    check(
      club && m && userId !== club.createdBy && m.role !== "owner",
      "This membership cannot be removed.",
      403
    );
    const allowed =
      demote || m.role === "officer" ? canManageOwnership(club, actor) : await isManager(club, actor, tx);
    check(allowed || (!demote && actor.id === userId), "You cannot change that membership.", 403);
    const ref = doc("memberships", m.id);
    if (demote && club.visibility === "private") {
      check(m.role === "officer", "Select an officer.");
      tx.update(ref, { role: "member", updatedAt: stamp() });
    } else {
      tx.create(db.collection("removedMemberships").doc(), { ...m, deletedAt: stamp() });
      tx.delete(ref);
      tx.update(doc("clubs", clubId), { memberCount: FieldValue.increment(-1) });
    }
    audit(tx, actor, clubId, demote ? "demoteOfficer" : "removeMember", m.id);
  }
  async function submitHours(data, actor, tx) {
    const c = await value(doc("clubs", data.clubId), tx);
    check(
      c && c.visibility === "private" && !c.archived && (await member(c.id, actor.id, tx)),
      "Join this club to submit hours.",
      403
    );
    check(data.date <= day() && data.date >= plusDays(day(), -365), "Choose a date in the past year.");
    tx.create(doc("hourLogs", data.id), {
      ...data,
      userId: actor.id,
      name: actor.name,
      status: "pending",
      createdAt: stamp(),
      at: new Date().toISOString(),
    });
  }
  async function importSchoolinksHours({ clubId, pdf, rows }, actor) {
    fullAccount(actor);
    // PDFs are processed in memory. The request contains no client-supplied approval status.
    check(await member(clubId, actor.id), "Join this club to import hours.", 403);
    const bytes = Buffer.from(pdf, "base64");
    check(
      bytes.length <= schoolinksPDF.maxBytes && bytes.toString("base64") === pdf,
      "Choose a valid Detailed Report PDF."
    );
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    let report;
    try {
      report = await schoolinksPDF.read(pdfjs, Uint8Array.from(bytes));
    } catch (error) {
      check(false, error.message || "Choose a readable SchooLinks Detailed Report PDF.");
    }
    const selected = [...new Set(rows)].map(index => report[index]);
    check(selected.every(Boolean), "Review the report and try again.");
    const today = day(),
      earliest = plusDays(today, -365);
    const eligible = selected.filter(
      row => row.decision !== "skip" && row.date >= earliest && row.date <= today
    );
    const result = { approved: 0, pending: 0, duplicates: 0, skipped: selected.length - eligible.length };
    if (!eligible.length) return result;

    return transact(actor, async tx => {
      const club = await value(doc("clubs", clubId), tx);
      check(
        club && club.visibility === "private" && !club.archived && (await member(clubId, actor.id, tx)),
        "Join this club to import hours.",
        403
      );
      const proposed = eligible.map(row => {
        const signature = hash(JSON.stringify([actor.id, clubId, row.fingerprint, row.occurrence]));
        return { row, signature, id: parseInt(signature.slice(0, 13), 16) + 1 };
      });
      check(
        new Set(proposed.map(record => record.id)).size === proposed.length,
        "Some entries conflict with each other.",
        409
      );
      const records = await tx.getAll(...proposed.map(record => doc("hourLogs", record.id)));
      const tallyResult = { ...result };
      const at = new Date().toISOString();
      let earned = 0;
      for (const [index, { row, signature, id }] of proposed.entries()) {
        const record = records[index];
        const approved = row.decision === "approved";
        const fields = approved
          ? {
              status: "approved",
              reviewedBy: "SchooLinks report",
              reviewedAt: today,
              schoolStatus: row.schoolStatus,
              autoConfirmed: true,
            }
          : { status: "pending", schoolStatus: row.schoolStatus };
        if (record.exists) {
          check(
            record.get("importSignature") === signature &&
              record.get("userId") === actor.id &&
              record.get("clubId") === clubId,
            "An entry conflicts with another record.",
            409
          );
          if (approved && record.get("status") === "pending") {
            tx.update(record.ref, { ...fields, updatedAt: stamp() });
          } else {
            tallyResult.duplicates++;
            continue;
          }
        } else {
          const { date, hours, activity, place, experience, supervisor, contact } = row;
          tx.create(record.ref, {
            id,
            clubId,
            userId: actor.id,
            name: actor.name,
            date,
            hours,
            activity,
            place,
            experience,
            supervisor,
            contact,
            ...fields,
            source: "schoolinks",
            importSignature: signature,
            createdAt: stamp(),
            at,
          });
        }
        tallyResult[row.decision]++;
        if (approved) earned += row.hours;
      }
      tally(tx, clubId, actor.id, Math.round(earned * 100) / 100);
      if (tallyResult.approved || tallyResult.pending)
        audit(
          tx,
          actor,
          clubId,
          "importSchoolinksHours",
          tallyResult.approved + " confirmed, " + tallyResult.pending + " pending",
          Math.round(earned * 100) / 100
        );
      return tallyResult;
    });
  }

  async function eventAction({ event: input, repeat, requestId }, actor, tx) {
    const { addressProof, ...e } = input;
    // An omitted venue clears an old label on update, just like an empty input.
    e.venueName ??= "";
    const ref = doc("events", e.id),
      old = await value(ref, tx);
    const club = e.clubId && (await manager(tx, actor, e.clubId));
    if (!club) check(orgManager(actor), "Request approval to post events.", 403);
    check(
      duration(e) > 0 && duration(e) <= maxShiftHours && !expiredEvent(e),
      "Choose an upcoming shift lasting at most 12 hours."
    );
    if (e.address) {
      const previousPoint = Address.same(e.address, old?.address) && old.addressPoint;
      e.location = Address.location(e.address, e.venueName);
      e.zip = e.address.zip;
      e.addressPoint = verifiedPoint(secret, actor.id, e.address, addressProof) || previousPoint || null;
    } else {
      check(
        !e.venueName &&
          requestId &&
          old &&
          !old.address &&
          e.location === old.location &&
          (e.zip || "") === (old.zip || ""),
        "Enter the event’s street address, city, state, and ZIP code."
      );
    }
    if (requestId) {
      check(
        old && old.clubId === e.clubId && (await managesEvent(old, actor, tx)),
        "You cannot edit this event.",
        403
      );
      check(!expiredEvent(old), "Past events cannot be edited.", 409);
      const receipt = doc("eventEdits", hash(actor.id + ":" + requestId));
      if (await value(receipt, tx)) return;
      const records = await roster(tx, e.id);
      check(
        !scheduleLocked(old, e, records),
        "The date and time are locked once attendance is recorded.",
        409
      );
      check(occupied(records) <= e.slots, "There are more bookings than spaces. Review the roster.", 409);
      const moved = await promote(tx, e, records);
      const changed = ["date", "start", "end", "location", "zip"].some(k => old[k] !== e[k]);
      tx.create(receipt, { eventId: e.id, createdAt: stamp() });
      tx.update(ref, {
        ...e,
        updatedAt: stamp(),
        version: (old.version || 0) + 1,
        registeredCount: occupied(records) + moved.length,
        waitlistCount: waiters(records).length - moved.length,
      });
      applyPromotions(tx, e, moved);
      if (changed)
        for (const r of records) {
          if (r.guestEmail || !["registered", "waitlist"].includes(r.status)) continue;
          const id = "updated-" + hash(requestId + ":" + r.id);
          tx.create(doc("notices", id), {
            id,
            userId: r.userId,
            read: false,
            clubId: e.clubId,
            at: new Date().toISOString(),
            text: `${e.title} changed. It now takes place on ${e.date} from ${e.start} to ${e.end} at ${e.location}.`,
          });
        }
      return;
    }
    const signature = hash(JSON.stringify({ e, repeat }));
    if (old) {
      check(old.postedBy === actor.id && old.signature === signature, "This event already exists.", 409);
      return;
    }
    check(Number.isSafeInteger(e.id + repeat), "Invalid event.");
    const events = Array.from({ length: repeat + 1 }, (_, n) => ({
      ...e,
      id: e.id + n,
      date: plusDays(e.date, n * 7),
    }));
    const deleted = await tx.getAll(...events.map(item => doc("eventDeletions", item.id)));
    check(!deleted.some(row => row.exists), "This event was deleted.", 409);
    for (const item of events)
      tx.create(doc("events", item.id), {
        ...item,
        discoverable: !club || club.visibility === "public",
        postedBy: actor.id,
        postedAt: day(),
        signature,
        createdAt: stamp(),
        version: 1,
        registeredCount: 0,
        waitlistCount: 0,
      });
    return { id: e.id };
  }
  async function attendance(data, actor, tx) {
    const e = await value(doc("events", data.eventId), tx);
    check(e && (await managesEvent(e, actor, tx)), "This roster is unavailable.", 403);
    check(e.date <= day(), "Check-in opens on the event date.", 409);
    const bulk = data.expected !== undefined;
    const rows = bulk
      ? (await roster(tx, e.id)).filter(r => r.status === "registered" && r.userId !== actor.id)
      : [await value(doc("regs", e.id + "_" + data.userId), tx)];
    if (bulk)
      check(
        rows.length === data.expected &&
          data.rosterVersion === String(e.version ?? 0) &&
          data.hours === duration(e),
        "The roster changed. Review it before checking everyone in.",
        409
      );
    for (const r of rows) {
      check(
        r &&
          r.eventId === e.id &&
          r.userId !== actor.id &&
          ["registered", "attended", "no-show"].includes(r.status),
        "Choose another active volunteer.",
        403
      );
      check(
        !data.fromStatus || data.fromStatus === r.status,
        "Attendance changed. Review the roster and try again.",
        409
      );
      const status = bulk ? "attended" : data.status || r.status;
      check(
        status === "attended"
          ? data.hours === duration(e) || (data.hours >= 0.25 && Number.isInteger(data.hours * 4))
          : data.hours === 0,
        "Enter up to 12 hours in quarter-hour increments for an attended shift."
      );
      const delta = data.hours - (r.hours || 0);
      tx.update(doc("regs", r.id), { status, hours: data.hours, updatedAt: stamp() });
      if (!bulk) tally(tx, e.clubId, r.userId, delta);
      else if (e.clubId && !r.guestEmail)
        tx.set(
          doc("clubTotals", e.clubId + "_" + r.userId),
          { clubId: e.clubId, userId: r.userId, hours: FieldValue.increment(delta), updatedAt: stamp() },
          { merge: true }
        );
    }
    if (bulk && e.clubId)
      tx.update(doc("clubs", e.clubId), { totalHours: FieldValue.increment(rows.length * data.hours) });
    tx.update(doc("events", e.id), { version: (e.version || 0) + 1 });
    audit(
      tx,
      actor,
      e.clubId,
      bulk ? "checkInAll" : "attendance",
      bulk ? e.id : rows[0].id,
      data.hours * rows.length
    );
  }

  const actions = {
    joinClub,
    rotateCode,
    removeMember,
    submitHours,
    createEvents: eventAction,
    editEvent: eventAction,
    attendance,
    checkInAll: attendance,
    demoteOfficer: (d, a, tx) => removeMember(d, a, tx, true),
    async editClub({ clubId, ...updates }, a, tx) {
      const club = await manager(tx, a, clubId, true);
      check(club.visibility === updates.visibility, "A club cannot change its type.");
      tx.update(doc("clubs", clubId), { ...updates, updatedAt: stamp() });
    },
    async setGoal({ clubId, req }, a, tx) {
      const club = await manager(tx, a, clubId);
      check(club.visibility === "private", "Open clubs do not have hour goals.");
      const goal = req && {
        hours: req.hours,
        label: req.label,
        start: req.start,
        end: req.end,
        ...(req.alertGap === undefined ? {} : { alertGap: req.alertGap }),
      };
      tx.update(doc("clubs", clubId), { req: goal, updatedAt: stamp() });
    },
    async previewHourReminders({ clubId }, actor, tx) {
      const { date, threshold, rows } = await hourReminderReview(tx, actor, clubId, day());
      return {
        date,
        threshold,
        rows: rows.map(({ userId, name, earned, expected }) => ({ userId, name, earned, expected })),
      };
    },
    async sendHourReminders({ clubId, date, userIds }, actor, tx) {
      check(date === day(), "The date changed. Review the recipients again.", 409);
      const { club, rows } = await hourReminderReview(tx, actor, clubId, date);
      const selected = new Set(userIds),
        targets = rows.filter(row => selected.has(row.userId));
      const at = new Date().toISOString();
      for (const { ref, userId, earned, expected } of targets) {
        tx.create(ref, {
          id: ref.id,
          ...Pace.reminder(club, userId, earned, expected, at),
          createdAt: stamp(),
        });
      }
      if (targets.length) audit(tx, actor, clubId, "sendHourReminders", targets.length);
      return { sent: targets.length, skipped: selected.size - targets.length };
    },
    async withdrawHours({ id }, a, tx) {
      const ref = doc("hourLogs", id),
        entry = await value(ref, tx);
      check(
        entry?.userId === a.id && entry.status === "pending",
        "Only your pending submissions can be withdrawn.",
        403
      );
      tx.delete(ref);
    },
    async saveSettings(data, a, tx) {
      check(a.admin, "Only site administrators can change settings.", 403);
      tx.set(doc("settings", "org"), { ...data, updatedAt: stamp() });
    },
    async reportEvent(data, a, tx) {
      const e = await value(doc("events", data.eventId), tx);
      check(
        e &&
          (!e.clubId ||
            (await value(doc("clubs", e.clubId), tx))?.visibility === "public" ||
            (await member(e.clubId, a.id, tx)) ||
            (await value(doc("regs", e.id + "_" + a.id), tx))),
        "Choose a visible event.",
        403
      );
      check(data.reason !== "Something else" || data.details.length >= 5, "Describe the issue.");
      tx.create(doc("concerns", data.id), {
        ...data,
        userId: a.id,
        status: "open",
        createdAt: stamp(),
        at: new Date().toISOString(),
      });
    },
    async resolveConcern({ id }, a, tx) {
      check(a.admin, "Only site administrators can resolve reports.", 403);
      tx.update(doc("concerns", id), { status: "resolved", updatedAt: stamp() });
    },
  };
  for (const action of [
    "createProfile",
    "saveProfile",
    "deleteCheck",
    "deleteProfile",
    "upgradeGuest",
    "finishTour",
    "requestOrganizer",
    "reviewOrganizer",
  ]) {
    actions[action] = (d, a, tx) => profileAction(action, d, a, tx);
  }
  const operations = Object.fromEntries(
    Object.entries(actions).map(([name, fn]) => [
      name,
      async (data, actor) => {
        if (!["upgradeGuest", "saveProfile", "deleteCheck", "deleteProfile", "finishTour"].includes(name))
          fullAccount(actor);
        return transact(actor, async tx => (await fn(data, actor, tx)) ?? { ok: true });
      },
    ])
  );
  return { ...operations, importSchoolinksHours };
};
