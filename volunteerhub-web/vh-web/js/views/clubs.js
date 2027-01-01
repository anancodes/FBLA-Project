/*
 * views/clubs.js
 * Clubs for members: join with a code, see progress toward each club's hour
 * requirement, and log outside service for approval.
 * Admin for owners, officers, and site admins: approve hours, track every
 * member's progress, run club events, manage officers, and share the join code.
 */
"use strict";

function clubProgress(h, req) {
  return `<div class="club-progress">
    <p><strong class="num">${fmtH(h.total)}</strong>${h.need ? ` of ${esc(h.need)} hours` : " hours"}${req?.label ? ` <span class="muted">for ${esc(req.label)}</span>` : ""}</p>
    ${h.need ? progressMeter(h.total, h.need, "Club hour requirement", "progressbar", `${fmtH(h.total)} of ${h.need} approved hours`) : ""}
  </div>`;
}

function vMyClubs(u) {
  const mine = clubsOf(u.id).map(c => ({ c, m: membershipOf(c.id, u.id) }));
  const former = state.hourLogs
    .filter(
      log => log.userId === u.id && log.status === "pending" && !mine.some(({ c }) => c.id === log.clubId)
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const join = `<form id="joinForm" class="filters join-club-form" novalidate>
    <div class="field grow"><label for="jc-code">${ui.demo ? "Demo club code" : "Club join code"}</label><input id="jc-code" name="code" maxlength="20" placeholder="e.g. HOSA-7K2PQM" autocomplete="off" aria-describedby="e-code"><span class="ferr" id="e-code"></span></div>
    <button class="btn" type="submit">Join club</button>
    ${progressRegion("join-club")}
  </form>`;
  return `<header class="head"><h1>Memberships</h1></header>
  ${
    mine.length
      ? `<section class="club-grid" aria-label="Your clubs">${mine
          .map(({ m, c }) => {
            const role = { member: "Member", officer: "Officer", owner: "Owner" }[clubRole(m)];
            return `<article class="club-entry stack">
      <div class="spread"><h2>${esc(c.name)}</h2><span class="small muted">${role}</span></div>
      ${c.about ? `<p class="muted small">${esc(c.about)}</p>` : ""}
      ${clubProgress(clubHours(c.id, u.id), c.req)}
      ${c.contact ? `<p>Club contact ${emailLink(c.contact)}</p>` : ""}
      <div class="row"><a class="btn secondary sm" href="#club-hours-${esc(c.id)}" data-act="nav" data-v="club-hours-${esc(c.id)}">View service record</a>${clubRole(m) !== "owner" ? `<button class="btn secondary sm" data-act="membershipConfirm" data-v="leave" data-id="${esc(m.id)}" aria-haspopup="dialog">Leave club</button>` : ""}</div>
    </article>`;
          })
          .join("")}</section>
  <details class="disclosure" id="join-another-club"><summary>Join another club</summary>${join}</details>`
      : `<p class="empty">Ask a private club for its join code. For open clubs, sign up directly in Opportunities.</p>${join}`
  }
  ${
    former.length
      ? `<section class="section"><h2>Pending hours from former clubs</h2>
    ${serviceLedger(
      former.map(log => clubLogRow(log, clubById(log.clubId)?.name)),
      "Pending hours from former clubs"
    )}</section>`
      : ""
  }`;
}

function clubLogRow(log, clubName) {
  const status = {
    approved: ["Approved", "good"],
    pending: ["Awaiting approval", "warn"],
    rejected: ["Not approved", "bad"],
  };
  const [label, tone] = status[log.status] || status.pending;
  const credited = log.source === "coordinator";
  return {
    date: log.date,
    title: log.activity,
    hours: log.hours,
    status: log.autoConfirmed ? "Confirmed from SchooLinks" : label,
    tone,
    note: log.note,
    email: credited ? clubById(log.clubId)?.contact : !V.email(log.contact || "") ? log.contact : "",
    source:
      clubName ||
      (credited
        ? "Officer credit"
        : log.source === "schoolinks"
          ? [log.experience, "SchooLinks import"].filter(Boolean).join(" · ")
          : log.place + " · Outside service"),
    action:
      log.status === "pending"
        ? `<button type="button" class="btn secondary sm" data-act="withdrawLog"
      data-id="${esc(log.id)}" aria-label="Withdraw hours for ${esc(log.activity)}" aria-haspopup="dialog">Withdraw</button>`
        : "",
  };
}

function vClubHours(u, id) {
  const club = clubById(id);
  if (!club || isOpenClub(club) || !membershipOf(id, u.id))
    return '<h1>Club hours</h1><p class="empty">Hours are available for clubs you belong to.</p>';
  const header = `<header class="head"><h1>${esc(club.name)} hours</h1>
    ${
      club.archived
        ? ""
        : `<div class="row">
      <button class="btn" data-act="logHours" data-id="${esc(club.id)}" aria-haspopup="dialog">Log outside hours</button>
      <button class="btn secondary" data-act="schoolinksImport" data-id="${esc(club.id)}" aria-haspopup="dialog">Import SchooLinks hours</button>
    </div>`
    }</header>`;
  const missing = DB.live ? Sync.outstanding(["regs", "hourLogs", "bookings", `clubEvents:${id}`]) : [];
  if (missing.length) return header + feedFeedback(missing, "your club service record", 2);
  const events = state.regs
    .filter(reg => reg.userId === u.id && reg.status === "attended")
    .map(reg => ({ reg, event: eventById(reg.eventId) }))
    .filter(row => row.event?.clubId === id)
    .map(({ reg, event }) => ({
      date: event.date,
      title: event.title,
      hours: reg.hours,
      status: "Confirmed",
      tone: "good",
      source: "Club shift",
      email: publishedEventEmail(event),
    }));
  const logs = state.hourLogs.filter(log => log.clubId === id && log.userId === u.id);
  const req = club.req;
  const datedRows = rows =>
    rows
      .sort((a, b) => b.date.localeCompare(a.date))
      .map(row =>
        req && (row.date < req.start || row.date > req.end)
          ? { ...row, source: row.source + " · Outside this term" }
          : row
      );
  const loggedRows = status => logs.filter(log => log.status === status).map(log => clubLogRow(log));
  const approved = datedRows([...events, ...loggedRows("approved")]);
  const pending = datedRows(loggedRows("pending"));
  const rejected = datedRows(loggedRows("rejected"));
  const termPeriod = req?.start && req?.end ? `${fmtDate(req.start)} to ${fmtDate(req.end)}` : "";
  return `${header}
    ${
      pending.length
        ? `<section class="section" aria-labelledby="club-pending-hours"><h2 id="club-pending-hours">Awaiting approval <strong class="record-count">${pending.length}</strong></h2>
      ${serviceLedger(pending, club.name + " hours awaiting approval")}</section>`
        : ""
    }
    <section class="section club-hours-approved" aria-labelledby="club-approved-hours"><h2 id="club-approved-hours">Approved hours</h2>
      ${termPeriod ? `<p class="muted small">${esc(termPeriod)}</p>` : ""}${clubProgress(clubHours(id, u.id), req)}
      ${approved.length ? serviceLedger(approved, club.name + " confirmed service record") : '<p class="muted">Confirmed club shifts and approved outside service will appear here.</p>'}
    </section>
    ${
      rejected.length
        ? `<section class="section" aria-labelledby="club-rejected-hours"><h2 id="club-rejected-hours">Not approved <strong class="record-count">${rejected.length}</strong></h2>
      ${serviceLedger(rejected, club.name + " hours not approved")}</section>`
        : ""
    }`;
}

function logForm(club) {
  return `<form id="logForm" class="stack" novalidate>
    <div class="spread"><h2>Log outside hours for ${esc(club.name)}</h2><button type="button" class="btn secondary sm" data-act="close">Close</button></div>
    <p class="muted small">For service you did on your own, outside club events. A club officer or owner will confirm with your supervisor before approving.</p>
    <input type="hidden" name="club" value="${esc(club.id)}"><span class="ferr" id="e-club" role="alert"></span>
    <div class="grid2">
      <div class="field"><label for="lg-date">Date</label><input id="lg-date" name="date" type="date" max="${TODAY}" value="${TODAY}"><span class="ferr" id="e-date"></span></div>
      <div class="field"><label for="lg-hours">Hours</label><input id="lg-hours" name="hours" type="number" step="0.25" min="0.25" max="24" placeholder="e.g. 2.5"><span class="ferr" id="e-hours"></span></div>
    </div>
    <div class="field"><label for="lg-place">Where did you volunteer?</label><input id="lg-place" name="place" maxlength="80" placeholder="e.g. Memorial Hospital, front desk"><span class="ferr" id="e-place"></span></div>
    <div class="field"><label for="lg-activity">What did you do?</label><textarea id="lg-activity" name="activity" rows="3" maxlength="400" placeholder="e.g. Greeted visitors and helped them find patient rooms."></textarea><span class="ferr" id="e-activity"></span></div>
    <div class="grid2">
      <div class="field"><label for="lg-sup">Supervisor's name</label><input id="lg-sup" name="supervisor" maxlength="60"><span class="ferr" id="e-supervisor"></span></div>
      <div class="field"><label for="lg-contact">Supervisor's email or phone</label><input id="lg-contact" name="contact" maxlength="80"><span class="ferr" id="e-contact"></span></div>
    </div>
    <div class="row" style="justify-content:flex-end"><button type="button" class="btn secondary" data-act="close">Cancel</button><button class="btn" type="submit">Submit for approval</button></div>
  </form>`;
}

/* ----- Managers ----- */
function clubReportRows(c, includeOwner = false) {
  const totals = HourPace.totals(c, state.events, state.regs, state.hourLogs);
  return clubMembers(c.id)
    .filter(m => includeOwner || m.role !== "owner")
    .map(m => ({ m, h: memberTotals(c, totals.get(m.userId)) }))
    .sort((a, b) => a.h.pct - b.h.pct || memberName(a.m.userId).localeCompare(memberName(b.m.userId)));
}
function downloadClubCSV(id) {
  const c = clubById(id);
  if (!c || isOpenClub(c) || !isClubManager(id)) return;
  const req = c.req;
  const data = hoursCSV(
    [
      "Member",
      "Email",
      "Role",
      "Club event hours",
      "Approved outside hours",
      "Total",
      "Required",
      "Pending hours",
    ],
    clubReportRows(c, true).map(({ m, h }) => [
      [memberName(m.userId), m.email, m.role, h.eventHours, h.approved, h.total, h.need || "", h.pending],
      c.contact,
    ]),
    [[`${c.name}: member hours${req ? ` (${req.label}, ${req.hours} required)` : ""}`], []]
  );
  downloadCSV(`${c.short.toLowerCase()}-member-hours.csv`, data);
}
function adminScope(u, events = false, clubs = managedClubs(u)) {
  const choices = clubs.map(c => ({ id: c.id, label: c.short, name: c.name }));
  if (events && DB.isVerifiedCoordinator(u))
    choices.unshift({ id: null, label: "All events", name: "All events you manage" });
  if (!choices.some(option => option.id === ui.club)) ui.club = choices[0]?.id;
  const picker =
    choices.length > 1
      ? `<div class="scope-picker" role="group" aria-label="Choose a club">
    ${choices.map(option => `<button type="button" data-act="pickClub" data-id="${option.id ?? ""}" aria-pressed="${option.id === ui.club}" title="${esc(option.name)}">${esc(option.label)}</button>`).join("")}
    </div>`
      : "";
  return { club: clubs.find(c => c.id === ui.club), picker };
}

function clubStats(count, hours, label, term = false, memberHours = null) {
  const breakdown =
    memberHours !== null && hours > memberHours
      ? `${fmtH(memberHours)} member hours and ${fmtH(hours - memberHours)} hours outside this roster`
      : "Includes guest hours";
  return `<div class="club-stats">
    <p><strong>${count.toLocaleString("en-US")}</strong> total ${label}</p>
    <p><strong>${fmtH(hours)}</strong> total club hours</p>
    <p class="muted small">${breakdown}${term ? " this term" : ""}.</p>
  </div>`;
}

function clubMembersView(u) {
  const { club: c, picker } = adminScope(u);
  if (!c) return '<h1>Members</h1><p class="empty">Choose a club you manage to see its volunteers.</p>';
  const missing = clubReportOutstanding(c);
  if (missing.length)
    return `${picker}<header class="head"><h1>${esc(c.name)}</h1></header>
    ${feedFeedback(missing, "service and attendance for " + c.name, 2, "roster")}`;
  if (isOpenClub(c)) return picker + openVolunteers(c, u);
  const roleOrder = { owner: 0, officer: 1, member: 2 };
  const req = c.req,
    rows = clubReportRows(c, true).sort((a, b) => roleOrder[a.m.role] - roleOrder[b.m.role]);
  const complete = !Sync.more([
    ...reviewFeeds(c.id),
    `clubEvents:${c.id}`,
    "events",
    "regs",
    ...state.events.filter(e => e.clubId === c.id).map(e => `rosters:${e.id}`),
  ]);
  const memberHours = complete ? sum(rows.map(({ h }) => h.total)) : null;
  return `${picker}<header class="head"><h1>${esc(c.name)}</h1></header>
    <div class="club-management stack">
    <section class="section" aria-label="Members">
      ${clubStats(rows.length, clubTotalHours(c), "members", !!req, memberHours)}
      <div class="spread"><p class="muted small">Approved member hours${req ? " within the current club term" : ""}. ${c.contact ? `Organizer email: ${emailLink(c.contact)}` : "Organizer email unavailable."}</p>${hoursExport(c.id)}</div>
      <div class="tablewrap"><table><thead><tr><th>Member</th><th>Role</th><th>Approved hours</th><th class="num">Pending</th><th class="num">Actions</th></tr></thead><tbody>${
        rows.length
          ? rows
              .map(
                ({
                  m,
                  h,
                }) => `<tr><td><b>${esc(memberName(m.userId))}</b><span class="sub">${emailLink(m.email)}</span></td><td>${m.role === "owner" ? "Owner" : m.role === "officer" ? "Officer" : "Member"}</td><td><div class="member-progress">${h.need ? progressMeter(h.total, h.need, `Hours for ${memberName(m.userId)}`, "progressbar") : ""}<span class="num">${fmtH(h.total)}${h.need ? `/${h.need}` : ""}</span></div></td><td class="num">${h.pending ? fmtH(h.pending) : "—"}</td><td><div class="row">${canManageOwnership(c.id, u) && m.userId !== u.id && m.role === "officer" ? `<button class="btn secondary sm" data-act="toggleOfficer" data-id="${esc(m.id)}">Remove officer access</button>` : ""}${m.userId !== u.id && !c.archived ? `<button type="button" class="btn secondary sm" data-act="clubCredit" data-id="${esc(m.id)}" aria-haspopup="dialog">Add hours</button>` : ""}
      ${m.userId !== u.id && (m.role === "member" || (m.role === "officer" && canManageOwnership(c.id, u))) ? `<button type="button" class="btn secondary sm" data-act="membershipConfirm" data-v="remove" data-id="${esc(m.id)}" aria-haspopup="dialog">Remove</button>` : ""}</div></td></tr>`
              )
              .join("")
          : `<tr><td colspan="5">No members yet. Share the club's join code.</td></tr>`
      }</tbody></table></div>
    </section>
    </div>`;
}

function reviewClubs(user) {
  return managedClubs(user).filter(club => !club.archived && !isOpenClub(club));
}

function pendingClubReviews(clubId) {
  return state.hourLogs.filter(log => log.clubId === clubId && log.status === "pending");
}

function reviewFeeds(clubId) {
  return [`clubMembers:${clubId}`, `clubHours:${clubId}`];
}

function hourReviewEntry(log, user) {
  const own = log.userId === user.id,
    active = membershipOf(log.clubId, log.userId);
  const date = fmtDate(log.date, { month: "short", day: "numeric", year: "numeric" });
  return `<li class="hour-review-entry">
    <div>
      <strong>${esc(log.activity)}</strong>
      <p class="muted small">${esc(date)} · ${esc(log.place)} · ${log.source === "schoolinks" ? "SchooLinks import" : "Outside service"}</p>
      ${log.supervisor || log.contact ? `<p class="muted small">Supervisor: ${esc(log.supervisor)} ${emailLink(log.contact)}</p>` : ""}
    </div>
    <strong class="num">${fmtH(log.hours)} hrs</strong>
    <div class="hour-review-action">${
      own
        ? '<p class="muted small">Another officer must review your hours.</p>'
        : `<div class="row">
        ${active ? `<button type="button" class="btn secondary sm" data-act="approveLog" data-id="${esc(log.id)}" aria-haspopup="dialog">Approve</button>` : '<span class="muted small">Former member</span>'}
        <button type="button" class="linkbtn small" data-act="declineHourEntry" data-id="${esc(log.id)}" aria-haspopup="dialog">Decline</button>
      </div>`
    }</div>
  </li>`;
}

function hourReviewView(user) {
  const { club, picker } = adminScope(user, false, reviewClubs(user));
  if (!club)
    return '<header class="head"><h1>Review hours</h1></header><p class="empty">No active private clubs to review.</p>';
  const missing = DB.live ? Sync.outstanding(reviewFeeds(club.id)) : [];
  const heading = '<h1 class="hour-review-title">Review hours</h1>';
  if (missing.length)
    return picker + `<header class="head">${heading}</header>` + feedFeedback(missing, "pending hours", 2);
  const complete = !Sync.more(reviewFeeds(club.id));
  const groups = new Map();
  const pending = pendingClubReviews(club.id).sort(
    (a, b) => a.name.localeCompare(b.name) || a.date.localeCompare(b.date)
  );
  for (const entry of pending) {
    if (!groups.has(entry.userId)) groups.set(entry.userId, []);
    groups.get(entry.userId).push(entry);
  }
  const canApprove = uid => uid !== user.id && !!membershipOf(club.id, uid);
  const eligibleGroups = [...groups].filter(([uid]) => canApprove(uid));
  const eligible = sum(eligibleGroups.map(([, entries]) => entries.length));
  return `${picker}<header class="head">${heading}
    ${complete && eligibleGroups.length > 1 ? `<button class="btn" type="button" data-act="approveHourBatch" aria-haspopup="dialog">Approve all ${eligible} entries</button>` : ""}
    </header>
    <div class="hour-review-list">
      <div class="review-summary"><h2><strong class="record-count">${pending.length}</strong> pending ${pending.length === 1 ? "entry" : "entries"}${complete ? "" : " loaded"}</h2>
        <span class="muted">${esc(club.name)}</span></div>
      ${!complete ? '<p class="muted small">Load the remaining club records to use bulk approval.</p>' : ""}
      ${
        groups.size
          ? [...groups]
              .map(
                ([uid, entries]) => `<section class="hour-review-member">
        <div class="spread hour-review-heading"><div><h2>${esc(entries[0].name)}</h2>
          <p class="muted small"><strong>${entries.length}</strong> ${entries.length === 1 ? "entry" : "entries"} · <strong>${fmtH(sum(entries.map(row => row.hours)))} hrs</strong></p></div>
          ${
            complete && entries.length > 1 && canApprove(uid)
              ? `<button class="btn secondary sm" type="button" data-act="approveHourBatch" data-v="${esc(uid)}"
            aria-label="Approve all for ${esc(entries[0].name)}" aria-haspopup="dialog">Approve all</button>`
              : ""
          }</div>
        <ul>${entries.map(log => hourReviewEntry(log, user)).join("")}</ul>
      </section>`
              )
              .join("")
          : '<p class="empty">No hours waiting for approval.</p>'
      }
    </div>`;
}

function adminClubRow(c, u) {
  const code = state.clubCodes[c.id];
  const key = `clubCodes:${c.id}`;
  const feed = DB.live ? Sync.outstanding([key])[0] : null;
  const failed = feed && Sync.failed(feed);
  const codeValue = code
    ? `<code>${esc(code)}</code><button class="linkbtn" data-act="copyCode" data-v="${esc(code)}">Copy code</button>`
    : failed
      ? `<span class="small load-status">Join code unavailable.</span><button class="linkbtn" data-act="retryFeeds" data-v="${esc(key)}">Try again</button>`
      : feed
        ? `<span class="small load-status load-inline" ${feed.show ? "" : "hidden"}>Loading join code…</span>`
        : '<span class="small muted">No active code</span>';
  const owner = canManageOwnership(c.id, u);
  const access =
    c.createdBy === u.id ? "Owner" : membershipOf(c.id, u.id)?.role === "officer" ? "Officer" : "Site admin";
  return `<section class="admin-club">
    <div><h2>${esc(c.name)}</h2><p class="muted small">${c.archived ? "Archived" : isOpenClub(c) ? "Open club" : "Private club"} · ${access}</p></div>
    ${c.archived || isOpenClub(c) ? "" : `<div class="club-code"><span class="small muted">Join code</span>${codeValue}</div>`}
    <div class="row">
      <button class="btn secondary sm" data-act="manageClub" data-id="${c.id}">${isOpenClub(c) ? "Volunteers" : "Members"}</button>
      ${!c.archived && !isOpenClub(c) ? `<button class="btn secondary sm" data-act="reviewClub" data-id="${c.id}">Review hours</button>` : ""}
      ${c.archived ? "" : `<button class="btn secondary sm" data-act="clubEvents" data-id="${c.id}">Events</button>`}
      ${DB.live && !c.archived && !owner ? `<button class="btn secondary sm" data-act="clubHistory" data-id="${c.id}" aria-haspopup="dialog">History</button>` : ""}
      ${
        owner
          ? `<details class="overflow-menu club-menu" id="club-menu-${c.id}"><summary id="club-actions-${c.id}" class="btn secondary sm">Club actions</summary><div class="overflow-panel">
        ${
          c.archived
            ? ""
            : `<button data-act="editClub" data-id="${c.id}">Edit club</button>
          ${
            isOpenClub(c)
              ? ""
              : `<button data-act="clubGoal" data-id="${c.id}">Set hour goal</button>
          <button data-act="rotateClubCode" data-id="${c.id}">New join code</button>`
          }
          <button data-act="addOfficer" data-id="${c.id}">Add officer</button>
          ${DB.live ? `<button data-act="clubHistory" data-id="${c.id}" aria-haspopup="dialog">Activity history</button>` : ""}`
        }
        ${c.createdBy === u.id ? `<button data-act="archiveClub" data-id="${c.id}" aria-haspopup="dialog">Delete club</button>` : ""}
      </div></details>`
          : ""
      }
    </div></section>`;
}
function manageClubsView(u) {
  const clubs = managedClubs(u);
  return `<header class="head"><h1>Clubs You Manage</h1>${createClubButton(u)}</header>
    ${u.admin && openConcerns().length ? `<button class="linkbtn" data-act="concerns">Review reported listings <strong>${openConcerns().length}</strong></button>` : ""}
    ${
      clubs.length
        ? `<div>${clubs.map(c => adminClubRow(c, u)).join("")}</div>`
        : `<section class="admin-empty" aria-labelledby="admin-empty-title">
      <h2 id="admin-empty-title">You don’t manage any clubs yet</h2>
      <p>Create a club to post volunteer shifts, manage sign-ups, and track service hours. Any club you’re added to as an officer will also appear here.</p>
    </section>`
    }`;
}

function clubForm(c, goalOnly = false) {
  const isNew = !c;
  c = c || { name: "", short: "", about: "", req: { hours: 0, label: "", start: TODAY, end: addDays(120) } };
  if (isNew) c = ui.clubDraft;
  const r = isNew
    ? { hours: c.reqHours || "", label: c.label || "", start: c.start || "", end: c.end || "" }
    : c.req || { hours: "", label: "", start: "", end: "" };
  const offerGoal = isNew && c.step === 2 && !isOpenClub(c);
  const step = isNew ? c.step : 0;
  const stages = ["Type", "Details", "Review"];
  const title = isNew
    ? `<header class="club-setup-head">
      <h2>Create a club</h2>
      <ol class="event-steps" aria-label="Club setup">${stages
        .map(
          (name, index) => `<li ${step === index + 1 ? 'aria-current="step"' : ""}>${index + 1}. ${name}</li>`
        )
        .join("")}</ol>
    </header>`
    : `<div class="spread">
      <h2>${goalOnly ? `Hour goal for ${esc(c.name)}` : `Edit ${esc(c.name)}`}</h2>
      <button type="button" class="btn secondary sm" data-act="close">Close</button></div>`;
  return `<form id="${goalOnly ? "clubGoalForm" : "clubForm"}" class="stack ${isNew ? "club-setup" : ""}" novalidate data-id="${isNew ? "" : c.id}">
    ${title}
    ${
      step === 1
        ? `<fieldset class="club-types"><legend>Who can join?</legend>
      <label><input type="radio" id="club-type-private" name="visibility" value="private" ${c.visibility === "private" ? "checked" : ""}>
        <span><strong>Private</strong><small>Members need a join code. Guests can still sign up through event links.</small></span></label>
      <label><input type="radio" id="club-type-open" name="visibility" value="public" ${c.visibility === "public" ? "checked" : ""}>
        <span><strong>Open</strong><small>Anyone can sign up in Opportunities. Track volunteers without a member list.</small></span></label>
      <p class="small muted">You can’t change the club type later.</p><span class="ferr" id="e-visibility"></span>
    </fieldset>`
        : ""
    }
    ${
      goalOnly || step === 1 || step === 3
        ? ""
        : `<div class="grid2">
      <div class="field"><label for="cl-name">Club name</label><input id="cl-name" name="name" maxlength="80" required aria-describedby="e-name" value="${esc(c.name)}" placeholder="e.g. National Honor Society"><span class="ferr" id="e-name"></span></div>
      <div class="field"><label for="cl-short">Short name${isNew ? ' <span class="muted">(optional)</span>' : ""}</label><input id="cl-short" name="short" maxlength="6" ${isNew ? "" : "required"} aria-describedby="cl-short-help e-short" value="${esc(c.short)}" placeholder="e.g. NHS" style="text-transform:uppercase"><span class="muted small" id="cl-short-help">${isNew ? "A short name is generated if left blank." : "Shown in club navigation."}</span><span class="ferr" id="e-short"></span></div>
    </div>
    <div class="field"><label for="cl-contact">Coordinator email</label><input id="cl-contact" name="contact" type="email" maxlength="254" autocomplete="off" ${isNew || c.contact ? "required" : ""} value="${esc(c.contact || "")}" placeholder="club@example.org" aria-describedby="cl-contact-help e-contact"><small id="cl-contact-help" class="muted">Use a public address for questions and volunteer hours exports.</small><span id="e-contact" class="ferr"></span></div>
    <div class="field"><label for="cl-about">Club description</label><textarea id="cl-about" name="about" maxlength="1000" rows="3" ${isNew ? "required" : ""} aria-describedby="cl-about-help e-about">${esc(c.about || "")}</textarea><small id="cl-about-help" class="muted">Describe the service your club provides in at least 20 characters.</small><span id="e-about" class="ferr"></span></div>`
    }
    ${
      step === 3
        ? `<dl class="club-review">
      <div><dt>Club name</dt><dd>${esc(c.name)} (${esc(c.short)})</dd></div>
      <div><dt>Type</dt><dd>${isOpenClub(c) ? "Open" : "Private"}</dd></div>
      <div><dt>Public contact</dt><dd>${esc(c.contact)}</dd></div>
      <div><dt>Description</dt><dd>${esc(c.about)}</dd></div>
      ${
        c.req
          ? `<div><dt>Member goal</dt><dd><strong>${fmtH(c.req.hours)} hours</strong> per member · ${esc(c.req.label)}
        <br>${fmtDate(c.req.start)} to ${fmtDate(c.req.end)}</dd></div>`
          : ""
      }
    </dl><p class="muted">You’ll be the club owner. ${isOpenClub(c) ? "You can publish your first event after creating the club." : "Your join code will appear in Admin after creation."}</p>`
        : ""
    }
    ${
      offerGoal
        ? `<label class="check club-goal-toggle">
      <input type="checkbox" id="cl-goal-toggle" name="goalEnabled" aria-controls="cl-goal-fields" ${c.goalEnabled ? "checked" : ""}>
      Set an hour goal for each member
    </label>`
        : ""
    }
    ${
      goalOnly || offerGoal
        ? `<fieldset class="stack club-extra" id="cl-goal-fields" ${offerGoal && !c.goalEnabled ? "hidden disabled" : ""}>
    <legend class="sr-only">Member hour goal</legend>
    <div class="grid2">
      <div class="field"><label for="cl-hours">Hours required</label><input id="cl-hours" name="reqHours" type="number" inputmode="decimal" step="0.25" min="${offerGoal ? "0.25" : "0"}" max="500" value="${esc(r.hours)}" aria-describedby="e-reqHours">
      ${goalOnly ? '<span class="muted small">0 for no requirement.</span>' : ""}<span class="ferr" id="e-reqHours"></span></div>
      <div class="field"><label for="cl-label">Term name</label><input id="cl-label" name="label" aria-describedby="e-label" maxlength="30" value="${esc(r.label)}" placeholder="e.g. Fall 2026"><span class="ferr" id="e-label"></span></div>
      <div class="field"><label for="cl-start">Term starts</label><input id="cl-start" name="start" aria-describedby="e-start" type="date" value="${esc(r.start)}"><span class="ferr" id="e-start"></span></div>
      <div class="field"><label for="cl-end">Term ends</label><input id="cl-end" name="end" aria-describedby="e-end" type="date" value="${esc(r.end)}"><span class="ferr" id="e-end"></span></div>
    </div>
    ${
      goalOnly
        ? `<div class="field"><label for="cl-reminder-gap">Reminder shortfall (hours)</label>
      <input id="cl-reminder-gap" name="alertGap" type="number" min=".25" max="500" step=".25" value="${esc(r.alertGap ?? "")}" aria-describedby="reminder-gap-help e-alertGap">
      <small id="reminder-gap-help" class="muted">Leave blank for a two-hour shortfall, or the full goal if it is smaller.</small><span class="ferr" id="e-alertGap"></span></div>
    <p class="muted small">Only hours earned during the term count toward this goal.</p>`
        : ""
    }
    </fieldset>`
        : ""
    }
    ${step === 3 ? progressRegion("create-club") : ""}
    <p class="formerr" id="club-setup-error" role="alert"></p>
    <div class="row club-setup-actions">
      <button type="button" class="btn secondary" data-act="${isNew ? "cancelClubSetup" : "close"}">Cancel</button>
      ${isNew && step > 1 ? '<button type="button" class="btn secondary" data-act="clubSetupBack">Back</button>' : ""}
      <button class="btn" type="submit">${isNew ? ["", "Enter club details", "Review club", "Create club"][step] : "Save changes"}</button>
    </div>
  </form>`;
}
