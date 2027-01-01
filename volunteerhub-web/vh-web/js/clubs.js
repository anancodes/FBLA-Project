/*
 * clubs.js
 * School clubs (like HOSA or NHS): members join with a code, earn hours at club events
 * and by logging outside service, and work toward an hour requirement each term.
 *
 * Data:
 *   clubs        {id, name, short, about, req:{hours, label, start, end}, createdBy}
 *   memberships  {id:"clubId_userId", clubId, userId, role:"member"|"officer"|"owner", name, email, joinedAt}
 *   hourLogs     {id, clubId, userId, name, date, hours, place, activity, supervisor, contact,
 *                 status:"pending"|"approved"|"rejected", reviewedBy, reviewedAt, note}
 *   clubCodes    {clubId: "HOSA-7K2P"}  join codes, visible only to the club's managers
 * Managers (the owner and officers) approve hours, run club events, and see member progress.
 */
"use strict";

const clubById = id => state.clubs.find(c => c.id === id);
// Open clubs have management grants only. Volunteers participate through event registrations.
const isGuestRegistration = r =>
  Boolean(r.guestEmail || r.guestName || String(r.userId).startsWith("guest_"));
const isOpenClub = club => club?.visibility === "public";
const membershipOf = (clubId, uid) => state.memberships.find(m => m.clubId === clubId && m.userId === uid);
const membershipsOf = uid => state.memberships.filter(m => m.userId === uid);
const clubsOf = uid =>
  membershipsOf(uid)
    .map(m => clubById(m.clubId))
    .filter(c => c && !isOpenClub(c));
function clubRole(m) {
  if (clubById(m.clubId)?.createdBy === m.userId) return "owner";
  return m.role === "officer" ? "officer" : "member";
}
const clubMembers = clubId =>
  state.memberships.filter(m => m.clubId === clubId).map(m => ({ ...m, role: clubRole(m) }));
const CLUB_LIMIT = 5;
const canCreateClub = u => !!u && !u.guest;
const clubsCreatedBy = u => state.clubs.filter(club => club.createdBy === u.id && !club.archived);
function createClubButton(u) {
  if (!canCreateClub(u)) return "";
  const count = clubsCreatedBy(u).length;
  return count < CLUB_LIMIT
    ? '<button class="btn" type="button" data-act="newClub" aria-haspopup="dialog">Create a Club</button>'
    : `<p class="muted small">${count} active clubs created. Limit of ${CLUB_LIMIT}.</p>`;
}

// Can this person run the club? Its owner and officers can; so can site admins.
function isClubManager(clubId, u = currentUser()) {
  const club = clubById(clubId);
  if (!u || u.guest || !club) return false;
  if (u.admin && !ui.demo) return true;
  const m = membershipOf(clubId, u.id);
  return club.createdBy === u.id || m?.role === "officer";
}
const canManageOwnership = (clubId, u = currentUser()) =>
  !!u && !u.guest && ((u.admin && !ui.demo) || clubById(clubId)?.createdBy === u.id);
const managedClubs = (u = currentUser()) => (u ? state.clubs.filter(c => isClubManager(c.id, u)) : []);

// A person's name for club screens. Club records keep names, so officers can see who
// their members are even though the database hides other students' full profiles.
function memberName(uid) {
  const u = state.users.find(x => x.id === uid);
  if (u) return u.name;
  const m = state.memberships.find(x => x.userId === uid);
  return m ? m.name : "Member";
}

// Can this person see a club event? Members of that club can; events without a club are for everyone.
const canSeeEvent = (e, u = currentUser()) =>
  !e.clubId ||
  (!clubById(e.clubId)?.archived &&
    (clubById(e.clubId)?.visibility === "public" || !!(u && membershipOf(e.clubId, u.id)) || u?.admin));

/* ----- Hours and progress ----- */
function memberTotals(club, entry = { eventHours: 0, approved: 0, pending: 0 }) {
  const total = entry.eventHours + entry.approved,
    need = club.req?.hours || 0;
  return { ...entry, total, need, pct: need ? Math.min(100, Math.round((total / need) * 100)) : 0 };
}
function clubReportOutstanding(club) {
  if (!DB.live) return [];
  return Sync.outstanding([
    "events",
    "regs",
    `clubEvents:${club.id}`,
    `clubMembers:${club.id}`,
    `clubHours:${club.id}`,
    ...state.events.filter(e => e.clubId === club.id).map(e => `rosters:${e.id}`),
  ]);
}
function clubTotalHours(club) {
  if (DB.live && !club.req && Number.isFinite(club.totalHours)) return club.totalHours;
  const totals = HourPace.totals(club, state.events, state.regs, state.hourLogs);
  return sum([...totals.values()].map(entry => entry.eventHours + entry.approved));
}
function clubHours(clubId, uid) {
  const club = clubById(clubId);
  const totals = HourPace.totals(club, state.events, state.regs, state.hourLogs);
  return memberTotals(club, totals.get(uid));
}
// Approved outside hours count toward a person's overall total too.
const approvedOutsideHours = uid =>
  sum(state.hourLogs.filter(l => l.userId === uid && l.status === "approved").map(l => l.hours));

/* ----- Join codes ----- */
function makeCode(short) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const random = crypto.getRandomValues(new Uint8Array(12));
  const tail = [...random].map(byte => alphabet[byte % alphabet.length]).join("");
  return `${short}-${tail}`;
}
const normalizeCode = s => String(s).trim().toUpperCase().replace(/\s+/g, "");

/* ----- Actions ----- */
function joinClub(form) {
  const code = normalizeCode(new FormData(form).get("code")),
    u = currentUser();
  if (ui.demo && (DB.live || !Object.values(state.clubCodes).includes(code))) {
    return showErrors(form, {
      code: "Only demo codes work here. Exit the demo and sign in to join a live club.",
    });
  }
  if (!/^[A-Z0-9]{2,6}-([A-Z0-9]{6}|[A-Z0-9]{12})$/.test(code))
    return showErrors(form, { code: "Enter the code your club gave you, like HOSA-7K2PQM." });
  const newMembership = clubId => ({
    id: `${clubId}_${u.id}`,
    clubId,
    userId: u.id,
    role: "member",
    name: u.name,
    email: u.email,
    joinedAt: TODAY,
    code,
  });
  if (DB.live) {
    let joined;
    const request = async () => {
      joined = await Cloud.workspace("joinClub", { code });
    };
    return runPending(
      "join-club",
      "Joining club…",
      form.querySelector('[type="submit"]'),
      request,
      () => {
        render();
        toast(`Welcome to ${joined.name}!`);
      },
      error => {
        const current = document.getElementById("joinForm");
        if (!current) return;
        const codeError = error?.code === "permission-denied" || error?.code === "not-found";
        showErrors(current, {
          code: codeError ? "This join code is unavailable. Check it with your club." : Cloud.friendly(error),
        });
      }
    );
  }
  const hit = Object.entries(state.clubCodes).find(([, c]) => c === code),
    clubId = hit ? asId(hit[0]) : null;
  const club = clubById(clubId);
  if (!club || isOpenClub(club) || club.archived)
    return showErrors(form, {
      code: "We couldn't find a club with that code. Check it with your club officers.",
    });
  if (membershipOf(clubId, u.id))
    return showErrors(form, { code: `You're already a member of ${club.name}.` });
  DB.add("memberships", newMembership(clubId));
  save();
  render();
  toast(`Welcome to ${club.name}!`);
}

function saveHourLog(form) {
  const fd = new FormData(form),
    u = currentUser(),
    d = Object.fromEntries(fd.entries());
  const hours = Number(d.hours),
    clubId = asId(d.club),
    club = clubById(clubId);
  const errs = {
    club:
      !club || club.archived || isOpenClub(club) || !membershipOf(clubId, u.id)
        ? "Choose a club you belong to."
        : "",
    date: !/^\d{4}-\d{2}-\d{2}$/.test(d.date)
      ? "Choose the date you volunteered."
      : d.date > TODAY
        ? "You can't log hours for a future date."
        : d.date < addDays(-365)
          ? "Hours must be from the past year."
          : "",
    hours: !(hours >= 0.25 && hours <= 24)
      ? "Enter between 0.25 and 24 hours."
      : Math.round(hours * 4) !== hours * 4
        ? "Use quarter hours, like 1.5 or 2.25."
        : "",
    place: V.text(d.place.trim(), "the location", 2, 160),
    activity: V.text(d.activity.trim(), "the activity", 10, 1000, true),
    supervisor: V.text(d.supervisor.trim(), "the supervisor’s name", 2, 80),
    contact:
      !V.email(d.contact) || (!V.phone(d.contact.trim()) && d.contact.trim().length > 0)
        ? ""
        : "Enter your supervisor's email or 10-digit phone, so officers can confirm.",
  };
  if (!showErrors(form, errs)) return;
  const record = {
    id: DB.newId("hourLogs"),
    clubId,
    userId: u.id,
    name: u.name,
    date: d.date,
    hours,
    place: d.place.trim(),
    activity: d.activity.trim(),
    supervisor: d.supervisor.trim(),
    contact: d.contact.trim(),
    status: "pending",
    at: new Date().toISOString(),
  };
  return saveFormRecord(form, "hourLogs", { id: record.id, record }, "Submitting hours…", () => {
    save();
    if (form.isConnected) closeModal();
    render();
    toast(`Logged ${fmtH(hours)} hours for ${clubById(clubId).name}. An officer will review them.`);
  });
}

function confirmHourReview(id, status, note, opener) {
  const log = state.hourLogs.find(record => record.id === id),
    u = currentUser();
  if (log?.status !== "pending" || !isClubManager(log.clubId, u) || log.userId === u.id) return;
  const approved = status === "approved",
    key = `review-hours:${id}`;
  openConfirmation(
    {
      title: approved ? "Approve these hours?" : "Decline these hours?",
      subject: `${log.name} · ${fmtH(log.hours)} hours`,
      detail: approved
        ? "These hours will count as approved service."
        : "The volunteer will receive your reason.",
      label: approved ? "Approve hours" : "Decline hours",
      key,
      opener,
      compact: !approved,
    },
    trigger => reviewLog(id, status, note, trigger)
  );
}

function reviewLog(id, status, note = "", trigger) {
  const l = state.hourLogs.find(x => x.id === id),
    u = currentUser();
  if (!l || !isClubManager(l.clubId, u))
    return toast("Only this club's officers and owner can review hours.", "bad");
  if (l.userId === u.id) return toast("Someone else needs to approve your own hours.", "bad");
  if (l.status !== "pending") return confirmationError(trigger, "These hours have already been reviewed.");
  const fields = { status, reviewedBy: u.name, reviewedAt: TODAY, note };
  const done = () => {
    if (!DB.live || !Cloud.workspaceURL())
      notify(
        l.userId,
        status === "approved"
          ? `${clubById(l.clubId).name} approved your ${fmtH(l.hours)} hours at ${l.place}.`
          : `${clubById(l.clubId).name} didn't approve your ${fmtH(l.hours)} hours at ${l.place}${note ? `: ${note}` : "."}`,
        `log-${l.id}-${status}`,
        l.clubId
      );
    if (status === "rejected") closeModal();
    save();
    toast(
      status === "approved"
        ? `Approved ${fmtH(l.hours)} hours for ${l.name}.`
        : `Hours not approved. ${l.name} was told why.`
    );
  };
  if (DB.live && Cloud.workspaceURL())
    return runPending(
      `review-hours:${id}`,
      "Saving review…",
      trigger,
      () => Cloud.workspace("reviewHours", { id, status, note }),
      done,
      error => confirmationError(trigger, Cloud.friendly(error))
    );
  if (DB.live)
    return saveLiveRecords(
      `review-hours:${id}`,
      "Saving review…",
      trigger,
      "hourLogs",
      [{ id, fields }],
      done
    );
  DB.update("hourLogs", l, fields);
  done();
  render();
}

function confirmHourWithdrawal(id, opener) {
  if (ui.view !== "clubs" && !clubHoursRoute(ui.view)) return;
  const log = state.hourLogs.find(record => record.id === id);
  if (log?.status !== "pending" || log.userId !== currentUser()?.id) return;
  const key = `withdraw-hours:${id}`;
  openConfirmation(
    {
      title: "Withdraw these hours?",
      subject: log.activity,
      detail: "This removes the entry from the club’s review queue.",
      label: "Withdraw hours",
      key,
      opener,
      compact: true,
    },
    trigger => {
      const remove = () => {
        state.hourLogs = state.hourLogs.filter(record => record.id !== id);
        save();
        render();
        toast("Hours withdrawn.");
      };
      if (DB.live)
        return runPending(
          key,
          "Withdrawing hours…",
          trigger,
          () => Cloud.workspace("withdrawHours", { id }),
          remove,
          error => confirmationError(trigger, Cloud.friendly(error))
        );
      const latest = state.hourLogs.find(record => record.id === id);
      if (latest?.status !== "pending")
        return confirmationError(trigger, "These hours have already been reviewed.");
      remove();
    }
  );
}

function captureClubStep(form) {
  const draft = ui.clubDraft;
  Object.assign(draft, Object.fromEntries(new FormData(form)));
  const toggle = form.elements.goalEnabled;
  if (toggle) draft.goalEnabled = toggle.checked;
  if (isOpenClub(draft)) draft.goalEnabled = false;
  return draft;
}

function saveClub(form, trigger, draftId) {
  const d = Object.fromEntries(new FormData(form).entries()),
    id = form.dataset.id ? asId(form.dataset.id) : null,
    old = id ? clubById(id) : null;
  const u = currentUser(),
    isNew = !id,
    goalOnly = form.id === "clubGoalForm";
  if (id && !old) return confirmationError(trigger, "This club is unavailable.");
  if (isNew && (!canCreateClub(u) || clubsCreatedBy(u).length >= CLUB_LIMIT)) {
    return confirmationError(trigger, "You can have up to five active clubs you created.");
  }
  if (isNew) {
    const draft = ui.clubDraft;
    if (!draft) return;
    captureClubStep(form);
    if (draft.step === 1) return clubSetupStep(2);
    Object.assign(d, draft);
  }
  if (old) d.visibility = old.visibility || "private";
  const open = isOpenClub(d);
  if (open && goalOnly) return;
  const goalRequested = isNew && !open && d.goalEnabled;
  const hours = open || (isNew && !goalRequested) || !d.reqHours ? 0 : Number(d.reqHours);
  if (goalOnly) {
    if (!old || old.archived || !isClubManager(id, u))
      return confirmationError(trigger, "You can set goals for active clubs you manage.");
    Object.assign(d, {
      name: old.name,
      about: old.about || "",
      contact: old.contact || "",
      short: old.short,
      visibility: old.visibility || "private",
    });
  } else if (old && !canManageOwnership(old.id, u))
    return toast("Only the owner can change these club settings.", "bad");
  let short = d.short.trim().toUpperCase();
  if (isNew && !short) {
    const words = d.name.toUpperCase().match(/[A-Z0-9]+/g) || [];
    const initials = words.length > 1 ? words.map(word => word[0]).join("") : words[0] || "";
    short = initials.length >= 2 ? initials.slice(0, 6) : "CLUB";
  }
  const customGap = Boolean(d.alertGap?.trim());
  const threshold = customGap ? Number(d.alertGap) : HourPace.defaultGap(hours);
  const errs = {
    visibility: ["private", "public"].includes(d.visibility) ? "" : "Choose a club type.",
    name: V.text(d.name.trim(), "the club name", 2, 80),
    short: !/^[A-Z0-9]{2,6}$/.test(short) ? "Use 2–6 letters or numbers, like HOSA." : "",
    contact: d.contact || isNew || old.contact ? V.email(d.contact.trim()) : "",
    about: V.text(
      d.about.trim(),
      "the club description",
      isNew || (d.about.trim() && old.about !== d.about.trim()) ? 20 : 0,
      1000,
      true
    ),
    reqHours:
      (!goalRequested && hours === 0) || (Number.isInteger(hours * 4) && hours >= 0.25 && hours <= 500)
        ? ""
        : "Enter 0.25 to 500 hours in quarter-hour increments.",
    label: hours || goalRequested ? V.text(d.label.trim(), "the term name", 2, 30) : "",
    start: (hours || goalRequested) && !d.start ? "Choose when the term starts." : "",
    end: (hours || goalRequested) && (!d.end || d.end <= d.start) ? "The term must end after it starts." : "",
    alertGap:
      hours && customGap && !(threshold >= 0.25 && threshold <= hours && Number.isInteger(threshold * 4))
        ? "Use quarter hours between 0.25 and the term goal."
        : "",
  };
  if (!showErrors(form, errs)) return false;
  const club = {
    name: d.name.trim(),
    short,
    about: d.about.trim(),
    visibility: d.visibility,
    ...(d.contact.trim() ? { contact: d.contact.trim().toLowerCase() } : {}),
    req: hours
      ? {
          hours,
          label: d.label.trim(),
          start: d.start,
          end: d.end,
          ...(customGap ? { alertGap: threshold } : {}),
        }
      : null,
  };
  if (isNew && ui.clubDraft.step === 2) {
    Object.assign(ui.clubDraft, club);
    return clubSetupStep(3);
  }
  if (isNew) {
    trigger = form.querySelector('[type="submit"]');
    draftId = ui.clubDraft.id;
  }
  if (goalOnly && !trigger)
    return openConfirmation(
      {
        title: "Update this hour goal?",
        subject: old.name,
        key: "edit-club",
        label: "Save hour goal",
        detail: club.req
          ? `Members will work toward ${fmtH(club.req.hours)} hours for ${club.req.label}.`
          : "This removes the current hour goal.",
        opener: form.querySelector('[type="submit"]'),
      },
      button => saveClub(form, button)
    );
  const { req, ...profile } = club;
  const settings = goalOnly ? { req } : profile;
  if (old && DB.live)
    return runPending(
      "edit-club",
      "Saving club…",
      trigger || form.querySelector('[type="submit"]'),
      () => DB.commit("clubs", [{ id: old.id, fields: settings }]),
      () => {
        if (form.isConnected) closeModal();
        render();
        toast("Club settings saved.");
      },
      error => confirmationError(trigger, Cloud.friendly(error))
    );
  if (old) {
    DB.update("clubs", old, settings);
    toast(`${club.name} was updated.`);
  } else {
    const clubId = draftId;
    const draft = ui.clubDraft;
    const done = () => {
      if (ui.clubDraft === draft) {
        ui.clubDraft = null;
        ui.club = clubId;
        ui.view = "manage";
      }
      toast(
        open
          ? `${club.name} was created. Add an event to get started.`
          : `${club.name} was created. Share the join code with your members.`
      );
    };
    if (DB.live)
      return runPending(
        "create-club",
        "Creating club…",
        trigger,
        () => Cloud.createClub({ id: clubId, ...club }),
        () => {
          const setupIsOpen = ui.clubDraft === draft;
          done();
          if (setupIsOpen) closeModal();
          render();
        },
        error => {
          const message = ui.clubDraft === draft && $("#club-setup-error");
          if (message) message.textContent = Cloud.friendly(error);
          else toast(Cloud.friendly(error), "bad");
        }
      );
    const record = { id: clubId, ...club, createdBy: u.id };
    const owner = {
      id: `${clubId}_${u.id}`,
      clubId,
      userId: u.id,
      role: "owner",
      name: u.name,
      email: u.email,
      joinedAt: TODAY,
    };
    const code = open ? null : makeCode(club.short);
    DB.add("clubs", record);
    DB.add("memberships", owner);
    if (code) setClubCode(record, code);
    done();
  }
  save();
  closeModal();
  render();
}
function clubSetupStep(step) {
  ui.clubDraft.step = step;
  openModal(clubForm(null), { dismissOnBackdrop: false, focusTitle: true });
}
function cancelClubSetup() {
  const form = $("#clubForm");
  if (!form || !ui.clubDraft || actionBlocked(form.querySelector('[type="submit"]'))) return;
  const draft = captureClubStep(form);
  if (![draft.name, draft.short, draft.about, draft.contact].some(value => value.trim())) return closeModal();
  openModal(
    `<section class="stack club-setup" id="discard-club">
    <h2>Discard club details?</h2>
    <p>You’ll lose the details you entered. Your club hasn’t been created.</p>
    <div class="row club-setup-actions">
      <button type="button" class="btn secondary" data-act="resumeClubSetup">Keep editing</button>
      <button type="button" class="btn danger" data-act="close">Discard details</button>
    </div>
  </section>`,
    { dismissOnBackdrop: false }
  );
}
function backClubSetup() {
  const form = $("#clubForm");
  if (!form || !ui.clubDraft) return;
  captureClubStep(form);
  clubSetupStep(ui.clubDraft.step - 1);
}

function setClubCode(c, code) {
  if (isOpenClub(c)) return;
  if (DB.live) return Cloud.setClubCode(c.id, code);
  state.clubCodes[c.id] = code;
}

function confirmClubCode(id, opener) {
  const club = clubById(id);
  if (!club || isOpenClub(club) || club.archived || !canManageOwnership(id)) return;
  const key = `rotate-club-code:${id}`;
  openConfirmation(
    {
      title: "Replace the club join code?",
      subject: club.name,
      detail: "The old code will stop accepting new members.",
      label: "Replace code",
      key,
      opener,
      compact: true,
    },
    trigger =>
      runPending(
        key,
        "Replacing code…",
        trigger,
        () => setClubCode(club, makeCode(club.short)),
        () => {
          save();
          render();
          toast("New join code created.");
        },
        error => confirmationError(trigger, Cloud.friendly(error))
      )
  );
}

function confirmMembershipChange(mode, id, opener) {
  const membership = state.memberships.find(m => m.id === id);
  const club = membership && clubById(membership.clubId),
    user = currentUser();
  if (!club || !user || clubRole(membership) === "owner") return;
  const leaving = mode === "leave";
  if (!leaving && clubRole(membership) === "officer" && !canManageOwnership(club.id, user)) return;
  if (
    leaving ? membership.userId !== user.id : membership.userId === user.id || !isClubManager(club.id, user)
  )
    return;
  openConfirmation(
    {
      title: isOpenClub(club)
        ? "Remove coordinator access?"
        : leaving
          ? "Leave this club?"
          : "Remove this member?",
      subject: leaving ? club.name : membership.name,
      detail: isOpenClub(club)
        ? "This ends access to event management and volunteer records."
        : leaving
          ? "Club announcements will disappear from your account."
          : `${membership.name} will lose access to ${club.name}'s club announcements and member-only listings.`,
      label: leaving ? "Leave club" : "Remove member",
      key: `membership:${id}`,
      opener,
      compact: true,
    },
    trigger => {
      const done = () => {
        state.memberships = state.memberships.filter(m => m.id !== id);
        if (leaving) clearDiscussionClub(club.id);
        save();
        render();
        toast(leaving ? `You left ${club.name}.` : `${membership.name} was removed.`);
      };
      if (DB.live)
        return runPending(
          `membership:${id}`,
          "Saving membership…",
          trigger,
          () =>
            Cloud.workspace("removeMember", { clubId: club.id, userId: membership.userId, confirm: true }),
          done,
          error => confirmationError(trigger, Cloud.friendly(error))
        );
      done();
    }
  );
}

function removeLocalClub(club) {
  const id = club.id,
    events = new Map(state.events.filter(e => e.clubId === id).map(e => [e.id, e]));
  state.regs = state.regs.flatMap(record => {
    if (!events.has(record.eventId)) return [record];
    if (record.status !== "attended" || isGuestRegistration(record)) return [];
    const { title, date, start, end, location, category } = events.get(record.eventId);
    return [
      {
        id: record.id,
        userId: record.userId,
        status: "attended",
        hours: record.hours,
        serviceEvent: { title, date, start, end, location, category, serviceContact: club.contact || "" },
      },
    ];
  });
  state.hourLogs = state.hourLogs.flatMap(entry => {
    if (entry.clubId !== id) return [entry];
    if (entry.status !== "approved") return [];
    const { id: logId, userId, date, hours, place } = entry;
    return [
      { id: logId, userId, date, hours, place, status: "approved", serviceContact: club.contact || "" },
    ];
  });
  state.events = state.events.filter(e => !events.has(e.id));
  state.announcements = state.announcements.filter(a => !events.has(Number(a.audience)));
  for (const link of Object.values(state.workspaceLinks || {}))
    if (events.has(link.eventId)) link.revoked = true;
  for (const key of ["memberships", "clubUpdates", "notices"])
    state[key] = (state[key] || []).filter(row => row.clubId !== id);
  delete state.clubCodes[id];
  DB.remove("clubs", id);
  save();
}

function clubBlockers(id) {
  const pending = pendingClubReviews(id).length;
  const upcoming = state.events.filter(e => e.clubId === id && !eventHasEnded(e)).length;
  return { pending, upcoming };
}

function confirmArchiveClub(id, opener) {
  const club = clubById(id),
    user = currentUser();
  if (!club || !user || user.guest || club.createdBy !== user.id) return;
  const name = club.name,
    key = `archive-club:${id}`;
  const menu = opener?.closest(".club-menu");
  if (menu) {
    menu.open = false;
    opener = menu.querySelector("summary");
  }
  const { pending, upcoming } = clubBlockers(id);
  if (pending || upcoming) {
    const steps = [];
    if (pending) steps.push(`Resolve ${pending} pending hour ${pending === 1 ? "request" : "requests"}.`);
    if (upcoming)
      steps.push(
        `Cancel ${upcoming} upcoming ${upcoming === 1 ? "shift" : "shifts"} or wait until ${upcoming === 1 ? "it ends" : "they end"}.`
      );
    return openConfirmation(
      {
        title: "Before you delete this club",
        subject: name,
        key,
        opener,
        detail: steps.join(" "),
        label: pending ? "Review hours" : "View events",
        dismiss: "Close",
      },
      () => {
        closeConfirmation(false);
        if (pending) handlers.reviewClub(null, id);
        else handlers.clubEvents(null, id);
      }
    );
  }
  openConfirmation(
    {
      title: "Permanently delete this club?",
      key,
      opener,
      danger: true,
      label: "Delete club",
      detail:
        "Members will lose access. Events, rosters, join codes and club announcements will be deleted. Verified hours stay in each volunteer’s My Hours. This cannot be undone.",
      content: `<div class="field delete-club-field"><label for="delete-club-name">Type “<strong>${esc(name)}</strong>” to confirm</label>
      <input id="delete-club-name" type="text" autocomplete="off" spellcheck="false" maxlength="80" required aria-describedby="confirmation-error"></div>`,
    },
    trigger => {
      const current = clubById(id),
        input = $("#delete-club-name");
      if (!current || current.createdBy !== currentUser()?.id || current.name !== name) {
        return confirmationError(trigger, "The club changed. Cancel and review it again.");
      }
      input.removeAttribute("aria-invalid");
      if (input.value.trim() !== name) {
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return confirmationError(trigger, "Type the club name exactly as shown.");
      }
      const blockers = clubBlockers(id);
      if (blockers.pending || blockers.upcoming)
        return confirmationError(trigger, "Resolve pending hours and cancel upcoming shifts first.");
      const done = result => {
        clearDiscussionClub(id);
        if (ui.club === id) ui.club = undefined;
        render();
        toast(
          result?.cleanupPending
            ? "Club deleted. Record cleanup will continue in the background."
            : "Club permanently deleted."
        );
      };
      if (DB.live)
        return runPending(
          key,
          "Deleting club…",
          trigger,
          () => Cloud.workspace("archiveClub", { clubId: id, name, confirm: true }),
          done,
          error => confirmationError(trigger, Cloud.friendly(error))
        );
      removeLocalClub(current);
      done();
    }
  );
}

function openAddOfficer(clubId) {
  const club = clubById(clubId);
  if (!club || club.archived || !canManageOwnership(clubId)) return;
  openModal(
    `<form id="addOfficerForm" data-club="${clubId}" class="stack" novalidate>
    <h2>Add an officer</h2>
    <p>Officers can manage ${isOpenClub(club) ? "events and attendance" : "events, members, and announcements"} for ${esc(club.name)}.</p>
    <div class="field"><label for="ci-email">Altruit account email</label>
      <input id="ci-email" name="email" type="email" maxlength="254" required aria-describedby="e-email">
      <span id="e-email" class="ferr"></span></div>
    ${progressRegion(`add-officer:${clubId}`)}
    <div class="row"><button type="button" class="btn secondary" data-act="close">Cancel</button>
      <button type="submit" class="btn">Add officer</button></div></form>`,
    { dismissOnBackdrop: false }
  );
}

function addOfficer(form) {
  const clubId = asId(form.dataset.club),
    club = clubById(clubId);
  const address = form.elements.email.value.trim().toLowerCase();
  if (!club || club.archived || !canManageOwnership(clubId)) return;
  if (!showErrors(form, { email: V.email(address) })) return;
  const done = ({ name }) => {
    if (form.isConnected) closeModal();
    render();
    toast(`${name} now has officer access.`);
  };
  if (DB.live)
    return runPending(
      `add-officer:${clubId}`,
      "Adding officer…",
      form.querySelector('[type="submit"]'),
      () => Cloud.workspace("addOfficer", { clubId, address }),
      done,
      error => {
        if (form.isConnected) showErrors(form, { email: Cloud.friendly(error) });
      }
    );
  const account = state.users.find(user => !user.guest && user.email.toLowerCase() === address);
  if (!account) return showErrors(form, { email: "This email isn’t associated with a Altruit account." });
  if (account.id === club.createdBy)
    return showErrors(form, { email: "This account already owns the club." });
  const membership = membershipOf(clubId, account.id);
  if (membership) DB.update("memberships", membership, { role: "officer" });
  else
    DB.add("memberships", {
      id: clubId + "_" + account.id,
      clubId,
      userId: account.id,
      role: "officer",
      name: account.name,
      email: account.email,
      joinedAt: TODAY,
    });
  save();
  done(account);
}

function openClubCredit(membershipId) {
  const member = state.memberships.find(m => m.id === membershipId),
    club = member && clubById(member.clubId);
  if (
    !club ||
    isOpenClub(club) ||
    club.archived ||
    !isClubManager(club.id) ||
    member.userId === currentUser().id
  )
    return;
  openModal(
    `<form id="clubCreditForm" class="stack" novalidate data-member="${esc(member.id)}">
    <div class="spread"><h2>Add hours for ${esc(member.name)}</h2><button type="button" class="btn secondary sm" data-act="close">Close</button></div>
    <p class="muted">Credit completed service for ${esc(club.name)}. Dates in the current term count toward its goal.</p>
    <div class="grid2">
      <div class="field"><label for="credit-date">Service date</label><input id="credit-date" name="date" type="date" required min="${addDays(-365)}" max="${TODAY}" value="${TODAY}" aria-describedby="e-date"><span id="e-date" class="ferr"></span></div>
      <div class="field"><label for="credit-hours">Hours</label><input id="credit-hours" name="hours" type="number" required min="0.25" max="24" step="0.25" aria-describedby="e-hours"><span id="e-hours" class="ferr"></span></div>
    </div>
    <div class="field"><label for="credit-activity">Service performed</label><textarea id="credit-activity" name="activity" rows="3" maxlength="400" required aria-describedby="e-activity"></textarea><span id="e-activity" class="ferr"></span></div>
    <div class="row"><button type="submit" class="btn" aria-haspopup="dialog">Review hours</button></div>
  </form>`,
    { dismissOnBackdrop: false }
  );
}

function saveClubCredit(form) {
  const member = state.memberships.find(m => m.id === form.dataset.member),
    club = member && clubById(member.clubId);
  const actor = currentUser();
  if (
    !club ||
    isOpenClub(club) ||
    club.archived ||
    !isClubManager(club.id, actor) ||
    member.userId === actor.id
  )
    return;
  const { date, hours, activity } = Object.fromEntries(new FormData(form)),
    amount = Number(hours),
    description = activity.trim();
  if (
    !showErrors(form, {
      date:
        !Number.isFinite(HourPace.day(date)) || date > TODAY || date < addDays(-365)
          ? "Choose a service date within the past year."
          : "",
      hours:
        amount < 0.25 || amount > 24 || !Number.isInteger(amount * 4)
          ? "Enter 0.25 to 24 hours in quarter-hour increments."
          : "",
      activity: V.text(description, "the service description", 10, 400, true),
    })
  )
    return;
  const id = DB.newId("hourLogs"),
    key = "club-credit:" + id;
  const input = { id, clubId: club.id, userId: member.userId, date, hours: amount, activity: description };
  openConfirmation(
    {
      title: "Add these hours?",
      subject: `${member.name} · ${fmtH(amount)} hours`,
      key,
      detail: `Adds an approved entry to ${club.name}'s service record for ${fmtDate(date)}.`,
      label: "Add hours",
      opener: form.querySelector('[type="submit"]'),
    },
    trigger => {
      const done = () => {
        if (form.isConnected) closeModal();
        render();
        toast(`Added ${fmtH(amount)} hours for ${member.name}.`);
      };
      if (DB.live) {
        return runPending(
          key,
          "Adding hours…",
          trigger,
          () => Cloud.workspace("creditClubHours", input),
          done,
          error => confirmationError(trigger, Cloud.friendly(error))
        );
      }
      if (!membershipOf(club.id, member.userId) || !isClubManager(club.id) || club.archived) {
        return confirmationError(trigger, "This club or member is unavailable.");
      }
      DB.add("hourLogs", {
        ...input,
        name: member.name,
        place: club.name,
        supervisor: actor.name,
        contact: club.contact || "",
        status: "approved",
        at: new Date().toISOString(),
        source: "coordinator",
        creditedBy: actor.id,
        reviewedBy: actor.name,
        reviewedAt: TODAY,
      });
      notify(member.userId, `${club.name} added ${fmtH(amount)} approved hours.`, key, club.id);
      save();
      done();
    }
  );
}

function showHistory(clubId) {
  if (!DB.live || !isClubManager(clubId)) return;
  openModal(`<div class="spread"><h2>Activity history</h2><button class="btn secondary sm" data-act="close">Close</button></div>
    <p class="muted">${esc(clubById(clubId).name)}</p>
    <ol id="history-items" class="stack" aria-live="polite"></ol>
    <button id="history-more" class="btn secondary" data-act="olderHistory" data-id="${clubId}">Load activity</button>`);
  loadHistory(clubId, document.getElementById("history-more"));
}

async function loadHistory(clubId, button) {
  const labels = {
    removeMember: "Removed a membership",
    addOfficer: "Granted officer access",
    demoteOfficer: "Removed officer access",
    deleteEvent: "Cancelled an event",
    removeRegistrant: "Removed a registration",
    rotateCode: "Replaced the join code",
    attendance: "Updated attendance",
    checkInAll: "Checked in volunteers",
    walkIn: "Added a walk-in",
    creditClubHours: "Added approved hours",
    reviewHours: "Reviewed a service entry",
    postClubAnnouncement: "Sent a club announcement",
    importSchoolinksHours: "Imported SchooLinks hours",
    postAnnouncement: "Sent an event announcement",
    archiveClub: "Archived the club",
    restoreClub: "Restored the club",
  };
  const user = currentUser()?.id;
  if (!button || button.disabled || !DB.live || !isClubManager(clubId)) return;
  button.disabled = true;
  button.textContent = "Loading activity…";
  try {
    const page = await Cloud.workspace("audit", { clubId, limit: 20, cursor: button.dataset.cursor });
    if (!button.isConnected || user !== currentUser()?.id || !isClubManager(clubId)) return;
    const list = document.getElementById("history-items");
    for (const row of page.items) {
      const item = document.createElement("li");
      item.textContent = `${labels[row.action] || "Updated club records"}${row.hours ? " (" + fmtH(row.hours) + " hrs)" : ""} · ${row.by} · ${new Date(row.at).toLocaleString()}`;
      list.append(item);
    }
    if (!list.children.length) list.textContent = "No activity recorded yet.";
    if (!page.cursor) button.remove();
    else {
      button.dataset.cursor = page.cursor;
      button.textContent = "Older activity";
      button.disabled = false;
    }
  } catch (err) {
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = "Try again";
      toast(Cloud.friendly(err), "bad");
    }
  }
}

let schoolinksPDFLoader,
  schoolinksPDFRetry = 0;
function getSchoolinksPDF() {
  schoolinksPDFLoader ||= (async () => {
    if (window.VH_OFFLINE_PDF_MODULES) {
      const [main, worker] = window.VH_OFFLINE_PDF_MODULES;
      globalThis.pdfjsWorker = await import(worker);
      return import(main);
    }
    const url = new URL("js/pdfjs/pdf.min.mjs", document.baseURI);
    if (schoolinksPDFRetry) url.searchParams.set("retry", String(schoolinksPDFRetry));
    const pdfjs = await import(url.href);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("js/pdfjs/pdf.worker.min.mjs", document.baseURI).href;
    return pdfjs;
  })().catch(async () => {
    schoolinksPDFLoader = null;
    schoolinksPDFRetry++;
    if (!window.VH_OFFLINE_PDF_MODULES) {
      try {
        const reader = await fetch(new URL("js/pdfjs/pdf.min.mjs", document.baseURI), {
          method: "HEAD",
          cache: "no-store",
        });
        if (reader.status === 503)
          throw {
            workspaceMessage:
              "The site is temporarily unavailable. Keep your PDF and try once the site is back.",
          };
      } catch (error) {
        if (error.workspaceMessage) throw error;
      }
    }
    throw new Error("The PDF reader is unavailable. Choose Review report to retry, or try again later.");
  });
  return schoolinksPDFLoader;
}

function openSchoolinksImport(id) {
  const club = clubById(id),
    user = currentUser();
  if (!club || club.archived || isOpenClub(club) || !user || !membershipOf(id, user.id)) return;
  openModal(
    `<form id="schoolinksForm" data-club="${esc(id)}" class="stack" novalidate>
    <h2>Import SchooLinks hours</h2>
    <div class="schoolinks-instructions">
      <h3>Download your Detailed Report</h3>
      <ol>
        <li>Open SchooLinks through your school portal.</li>
        <li>Go to <strong>Engage → Experience Tracking</strong> and open your club’s service hour tracker.</li>
        <li>Download the <strong>Detailed Report</strong> as a PDF and choose it below.</li>
      </ol>
    </div>
    <div class="field"><label for="schoolinks-file">SchooLinks Detailed Report PDF</label>
      <input type="file" id="schoolinks-file" name="file" accept=".pdf,application/pdf" aria-describedby="schoolinks-hint e-file">
      <small class="muted" id="schoolinks-hint">Use your own report. PDF size limit is 512 KB.</small>
      <span class="ferr" id="e-file" role="alert"></span></div>
    ${progressRegion("read-schoolinks")}
    <div class="row"><button class="btn secondary" type="button" data-act="close">Cancel</button>
      <button class="btn" type="submit" data-operation="read-schoolinks">Review report</button></div></form>`,
    { dismissOnBackdrop: false }
  );
}

function schoolinksReviewForm(club, report) {
  const earliest = addDays(-365);
  const entries = report
    .map((row, index) => ({ ...row, index }))
    .filter(row => row.decision !== "skip" && row.date >= earliest && row.date <= TODAY);
  const skipped = report.length - entries.length;
  return `<form class="stack" id="schoolinksReviewForm" novalidate><h2>Review service entries</h2>
    <p>Entries marked Approved in your report will count for ${esc(club.name)}. Entries pending school staff approval go to your club’s officers. All other statuses are skipped.</p>
    ${skipped ? `<p class="muted small">${skipped} ${skipped === 1 ? "entry was" : "entries were"} skipped because of status or date. Service dates must be within the past year.</p>` : ""}
    ${
      entries.length
        ? `<fieldset class="schoolinks-entry-picker">
      <legend>Select entries to import</legend>
      ${entries
        .map(
          row => `<label class="schoolinks-entry">
        <input type="checkbox" name="row" value="${row.index}" checked>
        <span><strong>${esc(row.activity)}</strong>
          <span class="muted small">${fmtDate(row.date)} · ${fmtH(row.hours)} hrs</span>
          <span class="small schoolinks-decision ${row.decision === "approved" ? "good" : "warn"}">${row.decision === "approved" ? "Auto-confirm" : "Send for officer review"}</span>
        </span></label>`
        )
        .join("")}
      </fieldset>`
        : '<p class="empty">There are no eligible entries in this report.</p>'
    }
    <p class="formerr" id="schoolinks-review-error" role="alert" hidden></p>
    ${progressRegion("schoolinks-import")}
    <div class="row">
      <button class="btn secondary" type="button" data-act="schoolinksImport" data-id="${esc(club.id)}">Choose another PDF</button>
      ${entries.length ? '<button class="btn" type="submit" data-operation="schoolinks-import">Import selected hours</button>' : ""}
      <button class="linkbtn" type="button" data-act="close">Cancel</button>
    </div></form>`;
}

function previewSchoolinksImport(form) {
  const file = form.elements.file.files[0],
    clubId = asId(form.dataset.club),
    user = currentUser();
  if (!file || !file.size || file.size > SchoolinksPDF.maxBytes) {
    return showErrors(form, { file: "Choose a Detailed Report PDF of 512 KB or less." });
  }
  const trigger = form.querySelector('[type="submit"]');
  return runPending(
    "read-schoolinks",
    "Reading service entries…",
    trigger,
    async () => {
      const header = new Uint8Array(await file.slice(0, 5).arrayBuffer());
      if (String.fromCharCode(...header) !== "%PDF-") {
        throw new Error(
          "This file isn’t a PDF. In SchooLinks, download the Detailed Report PDF instead of taking a screenshot."
        );
      }
      const pdfjs = await getSchoolinksPDF();
      return SchoolinksPDF.read(pdfjs, new Uint8Array(await file.arrayBuffer()));
    },
    report => {
      const club = clubById(clubId);
      if (
        !form.isConnected ||
        file !== form.elements.file.files[0] ||
        !club ||
        club.archived ||
        !membershipOf(clubId, user.id)
      )
        return;
      openModal(schoolinksReviewForm(club, report), { dismissOnBackdrop: false });
      $("#schoolinksReviewForm").report = { file, clubId, report };
    },
    error => {
      if (form.isConnected)
        showErrors(form, {
          file: error.workspaceMessage || error.message || "This report couldn’t be opened.",
        });
    }
  );
}

async function schoolinksBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.toBase64) return bytes.toBase64();
  let data = "";
  for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(data);
}

function importSchoolinksReport(form) {
  const { file, clubId, report } = form.report || {};
  const user = currentUser(),
    club = clubById(clubId);
  if (!file || !club || club.archived || !user || !membershipOf(clubId, user.id)) return;
  const error = $("#schoolinks-review-error"),
    rows = new FormData(form).getAll("row").map(Number);
  const say = message => {
    error.textContent = message;
    error.hidden = !message;
  };
  if (!rows.length) return say("Select at least one entry to import.");
  say("");
  return runPending(
    "schoolinks-import",
    "Importing service hours…",
    form.querySelector('[type="submit"]'),
    async () => {
      if (DB.live)
        return Cloud.workspace("importSchoolinksHours", {
          clubId,
          pdf: await schoolinksBase64(file),
          rows,
          confirm: true,
        });
      const result = { approved: 0, pending: 0, duplicates: 0, skipped: 0 };
      const earliest = addDays(-365);
      for (const index of new Set(rows)) {
        const row = report[index];
        if (!row || row.decision === "skip" || row.date < earliest || row.date > TODAY) {
          result.skipped++;
          continue;
        }
        const importSignature = JSON.stringify([row.fingerprint, row.occurrence]);
        const record = state.hourLogs.find(
          log =>
            log.clubId === clubId &&
            log.userId === user.id &&
            log.source === "schoolinks" &&
            log.importSignature === importSignature
        );
        const approved = row.decision === "approved";
        const fields = approved
          ? {
              status: "approved",
              autoConfirmed: true,
              reviewedBy: "SchooLinks report",
              reviewedAt: TODAY,
              schoolStatus: row.schoolStatus,
            }
          : { status: "pending", schoolStatus: row.schoolStatus };
        if (record) {
          if (approved && record.status === "pending") DB.update("hourLogs", record, fields);
          else {
            result.duplicates++;
            continue;
          }
        } else {
          const { date, hours, activity, place, experience, supervisor, contact } = row;
          DB.add("hourLogs", {
            id: DB.newId("hourLogs"),
            clubId,
            userId: user.id,
            name: user.name,
            date,
            hours,
            activity,
            place,
            experience,
            supervisor,
            contact,
            ...fields,
            source: "schoolinks",
            importSignature,
            at: new Date().toISOString(),
          });
        }
        result[row.decision]++;
      }
      return result;
    },
    result => {
      save();
      closeModal();
      render();
      toast(
        `${result.approved} confirmed, ${result.pending} sent for review.` +
          (result.duplicates ? ` ${result.duplicates} already recorded.` : "") +
          (result.skipped ? ` ${result.skipped} skipped.` : "")
      );
    },
    failure => say(Cloud.friendly(failure))
  );
}

function openHourDecline(id) {
  const log = state.hourLogs.find(row => row.id === id);
  const user = currentUser();
  if (
    !log ||
    log.status !== "pending" ||
    log.userId === user?.id ||
    !reviewClubs(user).some(club => club.id === log.clubId)
  )
    return;
  openModal(
    `<form id="declineHourForm" class="stack" data-id="${esc(id)}" novalidate>
    <h2>Decline hours</h2>
    <p>${esc(log.name)} · ${esc(log.activity)} · ${fmtH(log.hours)} hrs</p>
    <div class="field"><label for="hour-decline-note">Reason for declining</label>
      <textarea id="hour-decline-note" name="note" rows="3" maxlength="240" aria-describedby="e-note" required></textarea>
      <span id="e-note" class="ferr"></span></div>
    <div class="row"><button class="btn secondary" type="button" data-act="close">Cancel</button>
      <button class="btn" type="submit" aria-haspopup="dialog">Review decision</button></div>
  </form>`,
    { dismissOnBackdrop: false }
  );
}

function submitHourDecline(form) {
  const note = form.elements.note.value.trim();
  if (showErrors(form, { note: V.text(note, "the reason", 5, 240, true) })) {
    confirmHourReview(asId(form.dataset.id), "rejected", note, form.querySelector('[type="submit"]'));
  }
}

function confirmClubHourBatch(uid, opener) {
  const user = currentUser(),
    club = reviewClubs(user).find(record => record.id === ui.club);
  if (ui.view !== "review-hours" || !club || Sync.more(reviewFeeds(club.id))) return;
  // Capture exactly what the officer sees. Rows arriving after confirmation stay pending.
  const entries = pendingClubReviews(club.id).filter(
    row =>
      row.userId !== user.id &&
      (uid == null || String(row.userId) === String(uid)) &&
      membershipOf(club.id, row.userId)
  );
  if (!entries.length) return;
  const ids = entries.map(row => row.id),
    key = "approve-club-hours:" + club.id;
  const people = new Set(entries.map(row => row.userId)).size;
  const title = uid != null ? "Approve all hours for this member?" : "Approve all eligible member hours?";
  let completed = 0;
  openConfirmation(
    {
      title,
      subject: uid != null ? entries[0].name : club.name,
      key,
      opener,
      detail: `Approve ${entries.length} ${entries.length === 1 ? "entry" : "entries"} for ${people} ${people === 1 ? "member" : "members"} totaling ${fmtH(sum(entries.map(row => row.hours)))} hours. Your own hours still need another reviewer.`,
      label: "Confirm approval",
    },
    trigger =>
      runPending(
        key,
        "Approving hours…",
        trigger,
        async () => {
          if (DB.live) {
            while (completed < ids.length) {
              const batch = ids.slice(completed, completed + 80);
              await Cloud.workspace("approveHourBatch", { clubId: club.id, ids: batch, confirm: true });
              completed += batch.length;
            }
          } else {
            const latest = pendingClubReviews(club.id);
            if (
              !reviewClubs(currentUser()).some(row => row.id === club.id) ||
              !ids.every(id =>
                latest.some(
                  row =>
                    row.id === id && row.userId !== currentUser()?.id && membershipOf(club.id, row.userId)
                )
              )
            ) {
              throw { workspaceMessage: "The queue changed. Review the entries again." };
            }
            for (const row of latest.filter(row => ids.includes(row.id))) {
              DB.update("hourLogs", row, {
                status: "approved",
                reviewedBy: user.name,
                reviewedAt: TODAY,
                note: "",
              });
              notify(
                row.userId,
                `${club.name} approved your ${fmtH(row.hours)} hours at ${row.place}.`,
                `log-${row.id}-approved`,
                club.id
              );
            }
          }
        },
        () => {
          save();
          render();
          toast(`Approved ${ids.length} ${ids.length === 1 ? "entry" : "entries"}.`);
        },
        error =>
          confirmationError(
            trigger,
            (completed ? `${completed} entries processed. ` : "") + Cloud.friendly(error)
          )
      )
  );
}
