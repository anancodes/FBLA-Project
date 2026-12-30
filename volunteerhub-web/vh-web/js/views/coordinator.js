"use strict";

function concernsModal(){
  const list = openConcerns();
  return `<div class="spread"><h2>Reported concerns</h2><button class="btn secondary sm" data-act="close">Close</button></div>
    <p class="muted small">Check each listing, fix or delete it if needed, then mark the concern resolved.</p>
    ${list.length ? list.map(c => { const e = eventById(c.eventId); return `<div class="att-row"><span class="att-icon bad">${icon("alert")}</span>
      <div class="att-text"><b>${esc(c.reason)}</b><span>${e ? `${esc(e.title)} · ${fmtDate(e.date)} · posted by ${esc(posterOf(e).name)}` : "Event was deleted"}${c.details ? ` · "${esc(c.details)}"` : ""}</span>
      <span>Reported ${new Date(c.at).toLocaleDateString("en-US", {month:"short", day:"numeric"})} by ${esc(userById(c.userId).name)}</span></div>
      <div class="att-action">${e ? `<button class="btn secondary sm" data-act="calEvent" data-id="${esc(e.id)}">View listing</button>` : ""}<button class="btn sm" data-act="resolve" data-id="${esc(c.id)}">Resolve</button></div></div>`; }).join("")
      : `<div class="empty">No open concerns.</div>`}`;
}

function rosterButton(e, primary = false){
  return `<button class="btn ${primary ? "" : "secondary "}sm" data-act="goCheckin" aria-haspopup="dialog" data-id="${esc(e.id)}" aria-label="Roster for ${esc(e.title)}">Roster</button>`;
}

function eventQRButton(e){
  return canEditEvent(e) ? `<button type="button" class="btn secondary sm" data-act="shareEvent" data-id="${esc(e.id)}" aria-label="QR code for ${esc(e.title)}" aria-haspopup="dialog">QR code</button>` : "";
}

function rosterOutstanding(eventId){
  return DB.live ? Sync.outstanding([`rosters:${eventId}`]) : [];
}

function staffingText(e){
  if (DB.live && Number.isInteger(e.registeredCount)){
    const waiting=e.waitlistCount||0;
    return `<span class="staffing-text small muted">${e.registeredCount} of ${esc(e.slots)} signed up${waiting?`, ${waiting} waiting`:""}</span>`;
  }
  if (rosterOutstanding(e.id).length){
    return `<span class="staffing-text small muted">${Number.isInteger(e.registeredCount) ? `${e.registeredCount} of ${esc(e.slots)} signed up` : "Roster count unavailable"}</span>`;
  }
  const waiting = waitlistFor(e.id).length;
  return `<span class="staffing-text small muted">${activeRegs(e.id).length} of ${esc(e.slots)} signed up${waiting ? `, ${waiting} waiting` : ""}</span>`;
}

function cEvents(u){
  const {picker,club} = adminScope(u,true);
  const q = ui.ev.q.trim().toLowerCase();
  const events = state.events.filter(e => canManageEvent(e) && (!club || e.clubId === club.id));
  const upcoming = events.filter(e => !eventHasEnded(e)).sort(byDate);
  const past = events.filter(eventHasEnded).sort((a,b) => byDate(b,a));
  const list = (ui.ev.tab === "upcoming" ? upcoming : past).filter(e =>
    !q || `${e.title} ${e.location} ${e.category}`.toLowerCase().includes(q));
  const create = club ? `data-act="newClubEvent" data-id="${club.id}"` : 'data-act="newEvent"';
  const period = ui.ev.tab === "upcoming" ? "Upcoming" : "Past";
  const summary = [club?.short || "All events",period,...(q ? ["Search applied"] : [])].join(" · ");
  return `<header class="head"><h1>${club ? esc(club.name) : "Events"}</h1>
      ${club?.archived ? '<span class="muted">Archived</span>' : `<button class="btn" ${create} aria-haspopup="dialog">New event</button>`}</header>
    <section class="admin-event-listing" aria-labelledby="admin-event-period">
    <details class="disclosure event-toolbar" id="admin-event-filters">
      <summary id="admin-event-filter-toggle">Filters <span class="filter-summary">${esc(summary)}</span></summary>
      <div class="admin-event-filter-fields">
        ${picker}
        <div class="tabs" role="group" aria-label="Show events">
          <button type="button" aria-pressed="${ui.ev.tab === "upcoming"}" data-act="evtab" data-v="upcoming">Upcoming (${upcoming.length})</button>
          <button type="button" aria-pressed="${ui.ev.tab === "past"}" data-act="evtab" data-v="past">Past (${past.length})</button>
        </div>
        <div class="field"><label for="ev-q">Search events</label><input id="ev-q" type="search" data-filter="ev.q" value="${esc(ui.ev.q)}" placeholder="Event name, location, or cause"></div>
      </div>
    </details>
    <h2 class="sr-only" id="admin-event-period">${period} events</h2>
    ${list.length ? `<ul class="shift-list admin-events">${list.map(e => shiftRow(e,`<div class="row coordinator-event-actions">${rosterButton(e,true)}${eventQRButton(e)}
      ${canEditEvent(e) ? `<button class="btn secondary sm" data-act="editEvent" data-id="${e.id}" aria-label="Edit ${esc(e.title)}">Edit</button>` : ""}</div>`,staffingText(e))).join("")}</ul>`
      : `<p class="empty">No ${ui.ev.tab} events${q ? " match your search" : ""}.</p>`}
    </section>`;
}

function eventForm(e){
  const isNew = e?.id == null, isCopy = isNew && !!e?.title;
  const user = currentUser();
  e = e || {title:"", category:"Other", date:addDays(7), start:"09:00", end:"12:00", slots:8, skills:[], desc:""};
  const details = `
    <div class="field"><label for="ef-title">Event name</label><input id="ef-title" name="title" maxlength="80" value="${esc(e.title)}" placeholder="e.g. Saturday Food Sort" aria-describedby="e-title"><span class="ferr" id="e-title"></span></div>
    <fieldset class="event-time-fields"><legend>Date and time</legend><div class="grid3">
      <div class="field"><label for="ef-date">Date</label><input id="ef-date" name="date" type="date" value="${esc(e.date)}" aria-describedby="e-date"><span class="ferr" id="e-date"></span></div>
      <div class="field"><label for="ef-start">Start (CT)</label><input id="ef-start" name="start" type="time" value="${esc(e.start)}" aria-describedby="e-start"><span class="ferr" id="e-start"></span></div>
      <div class="field"><label for="ef-end">End (CT)</label><input id="ef-end" name="end" type="time" value="${esc(e.end)}" aria-describedby="e-end"><span class="ferr" id="e-end"></span></div>
    </div></fieldset>
    <div class="field"><label for="ef-desc">Description</label><textarea id="ef-desc" name="desc" rows="3" maxlength="2000" placeholder="What will volunteers do?" aria-describedby="e-desc">${esc(e.desc)}</textarea><span class="ferr" id="e-desc"></span></div>
    <div class="grid2 event-capacity-fields">
      <div class="field"><label for="ef-slots">Maximum volunteers</label><input id="ef-slots" name="slots" type="number" min="1" max="200" value="${esc(e.slots)}" aria-describedby="e-slots"><span class="ferr" id="e-slots"></span></div>
      <div class="field"><label for="ef-club">Event organizer</label><select id="ef-club" name="club" ${isNew ? "" : "disabled"}>${DB.isVerifiedCoordinator(user) ? '<option value="">All volunteers</option>' : ""}${managedClubs().filter(c => !c.archived || e.clubId === c.id).map(c => `<option value="${esc(c.id)}" ${e.clubId === c.id ? "selected" : ""}>${esc(c.short)} (${isOpenClub(c) ? "open" : "private"})</option>`).join("")}</select></div>
    </div>
    <details class="disclosure event-form-options"><summary>Optional event details</summary>
      <div class="event-form">
        <div class="grid2">
          <div class="field"><label for="ef-cat">Cause</label><select id="ef-cat" name="category">${CATS.map(c => `<option ${c === e.category ? "selected" : ""}>${c}</option>`).join("")}</select></div>
        </div>
        <div class="field"><span class="lbl">Helpful skills</span><div class="checks">${SKILLS.map(skill => `<label class="check"><input type="checkbox" name="skills" value="${skill}" ${e.skills.includes(skill) ? "checked" : ""}> ${skill}</label>`).join("")}</div></div>
        <div class="grid3">
          <div class="field"><label for="ef-bring">What to bring</label><input id="ef-bring" name="bring" maxlength="120" value="${esc(e.bring || "")}" aria-describedby="e-bring"><span class="ferr" id="e-bring"></span></div>
          <div class="field"><label for="ef-wear">What to wear</label><input id="ef-wear" name="wear" maxlength="120" value="${esc(e.wear || "")}" aria-describedby="e-wear"><span class="ferr" id="e-wear"></span></div>
          <div class="field"><label for="ef-age">Minimum age</label><input id="ef-age" name="minAge" type="number" min="0" max="21" value="${e.minAge ?? ""}" aria-describedby="e-minAge"><span class="ferr" id="e-minAge"></span></div>
        </div>
        ${isNew ? `<div class="field"><label for="ef-repeat">Repeat weekly</label><select id="ef-repeat" name="repeat" aria-describedby="e-repeat">${[0,1,2,3,4,5,6,7,8,10,12].map(n => `<option value="${n}">${n ? `For ${n} more ${n === 1 ? "week" : "weeks"}` : "Just this once"}</option>`).join("")}</select><span class="ferr" id="e-repeat"></span></div>` : ""}
      </div>
    </details>
  `;
  const location = eventAddressFields(e);
  return `<form id="eventForm" class="event-form${isNew ? " event-wizard" : ""}" novalidate data-id="${isNew ? "" : esc(e.id)}" ${isNew ? 'data-step="1"' : ""}>
    <header class="event-form-header"><h2>${isCopy ? `Copy of ${esc(e.title)}` : isNew ? "Create an event" : "Edit event"}</h2>
      ${isNew ? `<ol class="event-steps" aria-label="Event setup steps">
        <li data-event-step-label="1" aria-current="step">Details</li>
        <li data-event-step-label="2">Location</li>
        <li data-event-step-label="3">Review</li>
      </ol>` : ""}</header>
    <p class="formerr" id="ef-err" role="alert"></p>
    ${isNew ? `
      <section class="event-form" data-event-step="1" aria-labelledby="event-details-step">
        <h3 id="event-details-step" tabindex="-1">Set up the shift</h3>
        ${details}
      </section>
      <section class="event-form" data-event-step="2" aria-labelledby="event-location-step" hidden>
        <h3 id="event-location-step" tabindex="-1">Where should volunteers go?</h3>
        ${location}
      </section>
      <section class="event-form" data-event-step="3" aria-labelledby="event-review-step" hidden>
        <h3 id="event-review-step" tabindex="-1">Review your event</h3>
        <div id="event-draft-summary"></div>
      </section>
      <div class="event-form-actions">
        <button type="button" class="btn secondary" data-act="close">Cancel</button>
        <button type="button" class="btn secondary" data-act="eventStep" data-v="-1" hidden>Back</button>
        <button type="button" class="btn" data-act="eventStep" data-v="1">Continue to location</button>
        <button class="btn" type="submit" hidden>Publish event</button>
      </div>` : `
      ${details}${location}
      <p class="muted small">Changing the date, time, or location sends an update to signed-up volunteers.</p>
      <div class="event-form-actions"><button type="button" class="btn secondary" data-act="close">Cancel</button>
        <button class="btn" type="submit">Save changes</button></div>`}
  </form>`;
}

function rosterPerson(record){
  if (record.guestName) return {id:record.userId,name:record.guestName,email:record.guestEmail,phone:"",emergency:""};
  const user = userById(record.userId);
  // The public directory deliberately omits email. Contact comes from this authorized roster.
  const known = state.users.some(person => person.id === record.userId);
  return {...user, name:known ? user.name : record.participantName || memberName(record.userId),
    email:DB.live ? record.participantEmail || user.email || "" : user.contactEmail || record.participantEmail || user.email || "",
    phone:record.participantPhone || user.phone || ""};
}

function rosterContent(e){
  const title = `<div class="spread"><h2>Roster · ${esc(e.title)}</h2><button class="btn secondary sm" data-act="close">Close</button></div>`;
  const shift = `<div class="shift-when"><time datetime="${esc(e.date)}">${fmtDate(e.date, {weekday:"long", month:"long", day:"numeric"})}</time><span>${timeRange(e)}</span></div><p class="shift-place">${esc(e.location)}</p>`;
  const missing = rosterOutstanding(e.id);
  if (missing.length){
    ui.csv = null;
    return title + shift + feedFeedback(missing,"this event’s roster",3,"roster");
  }
  const more = Sync.pageControls(`rosters:${e.id}`);
  const roster = activeRegs(e.id).map(r => ({r, u:rosterPerson(r)})).sort((a,b) => a.u.name.localeCompare(b.u.name));
  const locked = e.date > TODAY;
  const present = roster.filter(x => x.r.status === "attended").length, absent = roster.filter(x => x.r.status === "no-show").length;
  const wait = waitlistFor(e.id).map(r => ({r, u:rosterPerson(r)}));
  // Only site coordinators can choose from the full directory. Other open-club hosts use the event QR.
  const people = e.clubId && !isOpenClub(clubById(e.clubId))
    ? clubMembers(e.clubId).map(m => ({id:m.userId, name:memberName(m.userId)}))
    : DB.isVerifiedCoordinator() ? state.users : [];
  const others = people.filter(p => p.id !== currentUser().id && !roster.some(x => x.u.id === p.id)).sort((a,b) => a.name.localeCompare(b.name));
  ui.csv = more ? null : {name:`roster-${e.date}-${e.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`, build:() => toCSV([[e.title, fmtDate(e.date), timeRange(e), e.location], [], ["Volunteer","Phone","Email","Status","Hours","Signature"], ...roster.map(({r, u}) => [u.name, u.phone, u.email, r.status, r.status === "attended" ? r.hours : "", ""])])};
  return `${title}
  <div class="stack">
    ${shift}
    ${progressRegion(`attendance:${e.id}`,{showAfterDelay:true})}
    ${more ? `<div class="row"><p role="status">Showing ${roster.length+wait.length} records. Load the rest before exporting or checking everyone in.</p>${more}</div>` : `<p class="report-recap"><strong>${roster.length} of ${esc(e.slots)} signed up</strong><span>${present} present</span><span>${absent} missed</span><span>${roster.length - present - absent} to check in</span></p>`}
    ${locked ? `<p class="formerr" style="background:var(--warn-soft);color:var(--warn)">Check-in opens on the day of the event (${fmtDate(e.date)}). </p>` : ""}
  </div>
  <div class="spread"><h3>Attendance</h3><div class="row">${!more && !locked && roster.some(x => x.r.status === "registered" && x.r.userId !== currentUser().id) ? `<button class="btn secondary sm" data-act="allPresent" aria-haspopup="dialog" data-id="${esc(e.id)}">Mark everyone else present</button>` : ""}${more ? "" : exportBar(e.id)}</div></div>
  <div class="tablewrap"><table><thead><tr><th>Volunteer</th><th>Status</th><th class="num">Hours</th><th class="num">Actions</th></tr></thead><tbody>
  ${roster.length ? roster.map(({r, u}) => `<tr><td><b>${esc(u.name)}</b>${isGuestRegistration(r) ? ' <span class="pill">Guest</span>' : ""}<span class="sub">${emailLink(u.email)}</span>${u.phone ? `<span class="sub">${esc(u.phone)}</span>` : ""}${u.emergency ? `<span class="sub">Emergency: ${esc(u.emergency)}</span>` : ""}${r.comments ? `<span class="sub">Comments: ${esc(r.comments)}</span>` : ""}</td>
    <td>${statusPill(r.status)}</td>
    <td class="num">${r.status === "attended" ? `<input class="hours-in" type="number" step="0.25" min="0.25" max="12" value="${esc(r.hours)}" data-hours="${esc(r.id)}" aria-label="Hours for ${esc(u.name)}" id="attendance-hours-${esc(r.id)}" ${locked || r.userId === currentUser().id ? "disabled" : ""}>` : "—"}</td>
    <td><div class="actions">${locked || r.userId === currentUser().id ? "" : r.status === "registered"
      ? `<button class="btn sm" data-act="mark" data-v="attended" data-id="${esc(r.id)}">Check in</button><button class="btn danger sm" data-act="mark" data-v="no-show" data-id="${esc(r.id)}">No-show</button>`
      : `<button class="btn secondary sm" data-act="mark" data-v="registered" data-id="${esc(r.id)}">Undo</button>`}${r.status === "registered" ? removalButton(r) : ""}</div></td></tr>`).join("") : `<tr><td colspan="4" class="muted">Nobody has signed up yet.</td></tr>`}
  </tbody></table></div>
  ${!more && wait.length ? `<section class="card"><h2>Waitlist (${wait.length})</h2><p class="muted small">If someone cancels, the first person in line gets the spot automatically. </p>
    ${wait.map(({r, u}, i) => `<div class="mini"><span class="datechip" style="padding:8px 0"><strong>${i + 1}</strong></span><div><h3>${esc(u.name)}</h3><p>${u.email ? emailLink(u.email) : esc(u.phone || "")}</p>${r.comments ? `<p class="muted small">${esc(r.comments)}</p>` : ""}</div>${removalButton(r)}</div>`).join("")}</section>` : ""}
  ${more || locked || !others.length ? "" : `<section class="card no-print"><h2>Add a walk-in</h2><p class="muted small">Someone showed up without signing up? Add them here and they'll be marked present.</p>
    <form id="walkinForm" class="row" style="margin-top:12px" novalidate><select id="wi-user" name="user" aria-label="Volunteer to add as a walk-in" style="flex:1;min-width:min(200px,100%)"><option value="">Choose a volunteer…</option>${others.map(u => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join("")}</select><button class="btn" type="submit" aria-haspopup="dialog">Add walk-in</button></form></section>`}`;
}

function removalButton(record){
  return `<button type="button" class="linkbtn remove-registration" data-act="removeRegistration" data-id="${esc(record.id)}" aria-haspopup="dialog">Remove</button>`;
}

function openVolunteers(club, user){
  const events = new Set(state.events.filter(e => e.clubId === club.id).map(e => e.id));
  const attendance = new Map();
  let totalHours = 0;
  for (const r of state.regs){
    if (!events.has(r.eventId) || r.status !== "attended") continue;
    totalHours += Number(r.hours) || 0;
    if (isGuestRegistration(r)) continue;
    const person = rosterPerson(r);
    const key = r.userId;
    const row = attendance.get(key) || {person,shifts:0,hours:0};
    row.shifts++;
    row.hours += r.hours;
    attendance.set(key,row);
  }
  const q = ui.vq.trim().toLowerCase();
  const rows = [...attendance.values()].filter(({person}) => !q || `${person.name} ${person.email || ""}`.toLowerCase().includes(q))
    .sort((a,b) => a.person.name.localeCompare(b.person.name));
  const managers = clubMembers(club.id).filter(m => m.role === "officer");
  ui.csv = {name:`${club.short.toLowerCase()}-volunteer-hours.csv`,build:() => hoursCSV(
    ["Volunteer","Email","Events attended","Hours"],rows.map(({person,shifts,hours}) =>
      [[person.name,person.email || "",shifts,hours],club.contact]))};
  return `<header class="head"><h1>${esc(club.name)}</h1>${rows.length ? hoursExport() : ""}</header>
    <section class="stack"><h2>Volunteers (${attendance.size})</h2>
    <p><strong>${fmtH(totalHours)} total club hours</strong> <span class="muted">including guests checked in at events</span></p>
    <p class="muted">Individual records show volunteers who used an account. ${club.contact ? `Organizer email: ${emailLink(club.contact)}` : "Organizer email unavailable."}</p>
    ${attendance.size ? `<div class="field"><label for="v-q">Search volunteers</label><input id="v-q" data-filter="vq" value="${esc(ui.vq)}" placeholder="Name or email"></div>
    <div class="tablewrap organization-directory"><table><thead><tr><th>Volunteer</th><th>Events attended</th><th>Hours</th></tr></thead><tbody>
    ${rows.map(({person,shifts,hours}) => `<tr><td><b>${esc(person.name)}</b><span class="sub">${emailLink(person.email)}</span></td><td>${shifts}</td><td>${fmtH(hours)}</td></tr>`).join("") || '<tr><td colspan="3">No volunteers match.</td></tr>'}
    </tbody></table></div>` : ""}
    ${managers.some(m => m.userId === user.id || canManageOwnership(club.id,user)) ? `<details class="disclosure"><summary>Officer access</summary>
      ${managers.filter(m => m.userId === user.id || canManageOwnership(club.id,user)).map(m => `<div class="spread"><strong>${esc(m.name)}</strong>
        <button type="button" class="btn secondary sm" data-act="membershipConfirm" data-v="${m.userId === user.id ? "leave" : "remove"}" data-id="${esc(m.id)}" aria-haspopup="dialog">${m.userId === user.id ? "Leave" : "Remove"}</button></div>`).join("")}</details>` : ""}
    </section>`;
}

function eventDetail(e){
  const n = activeRegs(e.id).length, w = waitlistFor(e.id).length;
  const concerns = state.concerns.filter(c => c.eventId === e.id && c.status === "open").length;
  return `<div class="spread"><h2>${esc(e.title)}</h2><button class="btn secondary sm" data-act="close">Close</button></div>
    <div class="shift-when"><time datetime="${esc(e.date)}">${fmtDate(e.date, {weekday:"long", month:"long", day:"numeric", year:"numeric"})}</time><span>${timeRange(e)}</span></div>
    <p class="shift-place">${esc(e.location)}</p>
    ${e.desc ? `<p class="shift-description">${esc(e.desc)}</p>` : ""}
    ${concerns ? `<p class="formerr">${concerns} open ${concerns === 1 ? "concern" : "concerns"} about this listing. See Admin.</p>` : ""}
    <p>${n} of ${esc(e.slots)} signed up${w ? `, ${w} on the waitlist` : ""}</p>
    <div class="row">${rosterButton(e)}${canEditEvent(e) ? `<button type="button" class="btn secondary" data-act="eventBroadcast" data-id="${e.id}" aria-haspopup="dialog">Send event update</button>` : ""}${canEditEvent(e) ? `<button class="btn" data-act="editEvent" data-id="${esc(e.id)}">Edit event</button>` : ""}${eventQRButton(e)}</div>
    <details class="disclosure event-details"><summary>Event options</summary>
      ${!isVerified(e) ? trustBox(e) : ""}
      ${eventFacts(e)}
      <div class="row"><button class="btn secondary sm" data-act="dupEvent" data-id="${esc(e.id)}">Copy event</button>${canEditEvent(e) ? `<button class="btn danger sm" type="button" data-act="deleteEvent" data-id="${esc(e.id)}" aria-haspopup="dialog">Delete event</button>` : ""}</div>
    </details>`;
}
