"use strict";

// Volunteer views use the same shift rows and service records in demo and live mode.

function shiftCancellationButton(reg, cls = "secondary sm") {
  const label = reg.status === "waitlist" ? "Leave waitlist" : "Cancel sign-up";
  return `<button class="btn ${cls}" type="button" data-act="cancelShift" data-id="${esc(reg.id)}" aria-haspopup="dialog">${label}</button>`;
}

// The sign-up button area for one event, based on the user's status for it.
function signupControl(e, u) {
  const r = myReg(u.id, e.id),
    left = spotsLeft(e);
  if (r && r.status === "registered") return `<span class="pill good">You're signed up</span>`;
  if (r && r.status === "waitlist")
    return `<span class="pill mark">Waitlist${waitlistPosition(r) ? " #" + waitlistPosition(r) : ""}</span>${shiftCancellationButton(r)}`;
  if (left > 0)
    return `<button class="btn" data-act="signup" aria-haspopup="dialog" data-id="${esc(e.id)}" aria-label="Sign up for ${esc(e.title)}">Sign up</button>`;
  if (!waitlistHasRoom(e)) return '<span class="pill">Waitlist full</span>';
  return `<button class="btn secondary" data-act="waitlist" aria-haspopup="dialog" data-id="${esc(e.id)}">Join waitlist</button>`;
}

// One reading order for public shifts and a volunteer's commitments.
function shiftRow(e, action = "", meta = "", distance = "") {
  return `<li class="shift-row">
    <div class="shift-copy">
      <h3><button class="linkbtn" type="button" data-act="moreInfo" data-id="${esc(e.id)}">${esc(e.title)}</button></h3>
      <div class="shift-when"><time datetime="${esc(e.date)}">${fmtDate(e.date, { weekday: "short", month: "short", day: "numeric", year: e.date.slice(0, 4) === TODAY.slice(0, 4) ? undefined : "numeric" })}</time><span>${timeRange(e)}</span></div>
      <div class="shift-venue"><p class="shift-place">${esc(e.location)}</p>${distance ? `<span class="shift-distance">${esc(distance)}</span>` : ""}</div>
      ${e.desc ? `<p class="shift-description">${esc(e.desc)}</p>` : ""}
    </div>
    ${action || meta ? `<div class="shift-actions">${meta}${action}</div>` : ""}
  </li>`;
}

function volunteerEventPopup(e, u) {
  const r = myReg(u.id, e.id),
    upcoming = !eventHasEnded(e) && !["attended", "no-show"].includes(r?.status);
  const registered = upcoming && r?.status === "registered";
  const action = registered ? shiftCancellationButton(r, "secondary") : upcoming ? signupControl(e, u) : "";
  const club = clubById(e.clubId);
  const place = venueOf(e),
    address = !e.address && eventHasLocation(e) ? addressOf(e) : "",
    organizer = posterOf(e),
    contact = eventEmail(e);
  const origin = searchOrigin();
  return `<div class="spread"><h2>${esc(e.title)}</h2><button class="btn secondary sm" data-act="close">Close</button></div>
    <div class="shift-when"><time datetime="${esc(e.date)}">${fmtDate(e.date, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</time><span>${timeRange(e)}</span></div>
    <div><p class="shift-place">${esc(e.location)}</p>${address ? `<p class="muted">${esc(address)}</p>` : ""}
      ${origin && eventHasLocation(e) ? `<p class="muted small">${fmtMiles(milesTo(e, origin))} from ${esc(origin.zip)}</p>` : ""}</div>
    ${e.desc ? `<p class="shift-description">${esc(e.desc)}</p>` : ""}
    ${isVerified(e) ? "" : trustBox(e)}
    ${e.minAge || e.bring || e.wear ? `<div class="section">${e.minAge ? `<p><b>Minimum age:</b> ${e.minAge}</p>` : ""}${e.bring ? `<p><b>Bring:</b> ${esc(e.bring)}</p>` : ""}${e.wear ? `<p><b>Wear:</b> ${esc(e.wear)}</p>` : ""}</div>` : ""}
    <details class="disclosure event-details"><summary>Organizer and access details</summary>
      <p>${club ? esc(club.name) : esc(organizer.name)}${!club && organizer.org ? `, ${esc(organizer.org)}` : ""}${!club && organizer.verified ? " (verified organizer)" : ""}</p>
      ${contact ? `<p>${emailLink(contact)}</p>` : ""}${!club && organizer.phone ? `<p>${esc(organizer.phone)}</p>` : ""}
      ${place.parking ? `<p><b>Parking:</b> ${esc(place.parking)}</p>` : ""}${place.access ? `<p><b>Accessibility:</b> ${esc(place.access)}</p>` : ""}
      ${e.skills.length ? `<p><b>Helpful skills:</b> ${esc(e.skills.join(", "))}</p>` : ""}
      <button class="linkbtn small" data-act="concern" data-id="${esc(e.id)}">Report a concern</button>
    </details>
    <div class="popup-actions">
      <div class="row">${registered ? "<strong>You're signed up</strong>" : ""}${action}</div>
      ${registered ? `<button class="btn secondary" data-act="ics" data-id="${esc(e.id)}">Add to my calendar</button>` : ""}
    </div>`;
}

// Form to report a listing that looks wrong, unsafe, or like a scam.
function concernForm(e) {
  const reasons = [
    "Asks for money, bank details, or ID numbers",
    "Doesn't seem like a real organization",
    "Feels unsafe",
    "Wrong date, time, or place",
    "Something else",
  ];
  return `<form id="concernForm" class="stack" novalidate data-id="${esc(e.id)}">
    <div class="spread"><h2>Report a concern</h2><button type="button" class="btn secondary sm" data-act="moreInfo" data-id="${esc(e.id)}">Back</button></div>
    <p class="muted">About <b>${esc(e.title)}</b> on ${fmtDate(e.date)}. Site admins review reports. Organizers without admin access cannot see them.</p>
    <div class="field"><span class="lbl">What's wrong?</span><div class="stack" role="radiogroup">${reasons.map((r, i) => `<label class="check" style="border-radius:10px"><input type="radio" name="reason" value="${esc(r)}" ${i === 0 ? "" : ""}> ${esc(r)}</label>`).join("")}</div><span class="ferr" id="e-reason"></span></div>
    <div class="field"><label for="cf-details">Details <span class="muted">(required for "Something else")</span></label><textarea id="cf-details" name="details" rows="3" maxlength="500"></textarea><span class="ferr" id="e-details"></span></div>
    <p class="small muted">If you're ever in danger, call 911 first.</p>
    <div class="row" style="justify-content:flex-end"><button class="btn" type="submit">Send report</button></div>
  </form>`;
}

function vFind(u) {
  const privateFeed = ui.view === "club-opportunities";
  const f = ui.find,
    q = f.q.trim().toLowerCase(),
    origin = privateFeed ? null : searchOrigin();
  const heading = `<header class="head"><h1>${privateFeed ? "Club events" : "Opportunities"}</h1></header>`;
  const memberships = clubsOf(u.id);
  const activeClubs = new Set(memberships.filter(club => !club.archived).map(club => club.id));
  const membershipFeeds = DB.live ? Sync.outstanding(["memberships", "clubs"]) : [];
  if (privateFeed && membershipFeeds.length)
    return heading + feedFeedback(membershipFeeds, "your club memberships", 1);
  if (privateFeed && !activeClubs.size)
    return (
      heading +
      `<section class="opportunities-empty" id="opportunities-empty">
    <h2>${memberships.length ? "You have no active clubs" : "You haven’t joined a club"}</h2>
    <p>Events from your active clubs will appear here.</p></section>`
    );
  const missing = DB.live
    ? Sync.outstanding([...requiredFeeds(ui.view), ...(privateFeed ? [] : ["organizers", "clubs"])])
    : [];
  const scoped = state.events.filter(event => {
    const club = clubById(event.clubId);
    return privateFeed ? activeClubs.has(event.clubId) : !event.clubId || isOpenClub(club);
  });
  let list = scoped
    .filter(event => canRequestShift(event, u) && (spotsLeft(event) > 0 || waitlistHasRoom(event)))
    .sort(byDate);
  if (!missing.length && !list.length) {
    const moreShifts = Sync.more(privateFeed ? [...activeClubs].map(id => `clubEvents:${id}`) : ["events"]);
    const posted = scoped.some(event => !eventHasEnded(event) && canSeeEvent(event, u) && isVerified(event));
    const title = moreShifts
      ? "No bookable shifts loaded"
      : posted
        ? "No shifts available to book"
        : privateFeed
          ? "No upcoming club events"
          : "No upcoming public shifts";
    const detail = moreShifts
      ? "Load more records to check for other shifts."
      : posted
        ? "All posted shifts are full, already booked, or overlap with your schedule."
        : privateFeed
          ? "Your clubs’ new events will appear here."
          : "Public shifts will appear here when organizers post them.";
    return (
      heading +
      `<section class="opportunities-empty" id="opportunities-empty">
      <h2>${title}</h2><p>${detail}</p></section>`
    );
  }
  if (q)
    list = list.filter(e =>
      [
        clubById(e.clubId)?.name,
        clubById(e.clubId)?.short,
        e.title,
        e.category,
        e.desc,
        privateFeed ? e.venueName : e.location,
        !privateFeed && eventHasLocation(e) ? addressOf(e) : "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  const distances = new Map();
  if (origin) {
    for (const event of list) if (eventHasLocation(event)) distances.set(event.id, milesTo(event, origin));
    if (f.radius !== "any") list = list.filter(e => distances.get(e.id) <= +f.radius);
    list.sort(
      (a, b) => (distances.get(a.id) ?? Infinity) - (distances.get(b.id) ?? Infinity) || byDate(a, b)
    );
  }
  const open = list.filter(event => spotsLeft(event) > 0);
  const waiting = list.filter(event => spotsLeft(event) <= 0);
  const rows = events =>
    events
      .map(event =>
        shiftRow(
          event,
          signupControl(event, u),
          event.clubId ? `<span class="muted small">${esc(clubById(event.clubId)?.short || "")}</span>` : "",
          distances.has(event.id) ? fmtMiles(distances.get(event.id)) : ""
        )
      )
      .join("");
  return `${heading}
  <form id="findForm" class="search-form" role="search" novalidate>
    <div class="field opportunity-query">
      <label for="f-q" class="sr-only">Search opportunities</label>
      <input id="f-q" type="search" name="q" maxlength="120" value="${esc(f.q)}" placeholder="${privateFeed ? "Event or club" : "Event or place"}" aria-describedby="e-q">
      <span class="ferr" id="e-q"></span>
    </div>
    ${
      privateFeed
        ? ""
        : `<label class="location-switch">
      <input type="checkbox" role="switch" id="f-nearby" name="nearby" aria-controls="nearby-filters" ${origin ? "checked" : ""}>
      Filter by location</label>
    <div id="nearby-filters">
      <div class="field"><label class="sr-only" for="f-location">ZIP code</label>
        <input id="f-location" name="zip" inputmode="numeric" autocomplete="off" maxlength="5" value="${esc(origin?.zip || "")}" placeholder="ZIP code" aria-describedby="e-zip">
      </div>
      <div class="field"><label for="f-radius" class="sr-only">Distance from ZIP code</label>
        <select id="f-radius" name="radius">${["5", "10", "25", "50", "any"]
          .map(
            v =>
              `<option value="${v}" ${f.radius === v ? "selected" : ""}>${v === "any" ? "Any distance" : `Within ${v} miles`}</option>`
          )
          .join("")}</select>
      </div>
      <span class="ferr" id="e-zip"></span>
    </div>`
    }
    <button class="btn" type="submit">Search</button>
  </form>
  ${
    missing.length
      ? feedFeedback(missing)
      : `<section id="search-results" class="section" tabindex="-1" aria-labelledby="search-results-title"><div class="spread results-heading">
      <h2 id="search-results-title" aria-live="polite">${list.length ? `<strong class="record-count">${open.length}</strong> ${open.length === 1 ? "open shift" : "open shifts"}` : "No shifts match your filters"}</h2>
      ${privateFeed && list.length ? listCalToggle(f.mode || "list", "find") : ""}
      ${list.length && (q || origin) ? '<button type="button" class="linkbtn" data-act="clearOpportunityFilters">Clear filters</button>' : ""}
    </div>
    ${
      !list.length
        ? `<div class="search-reset"><button type="button" class="btn secondary" data-act="clearOpportunityFilters">Clear filters</button></div>`
        : privateFeed && f.mode === "calendar"
          ? calendarView(list, event =>
              spotsLeft(event) > 0
                ? calChip(event, "open", "Open shift")
                : calChip(event, "waitlisted", "Waitlist available")
            )
          : `${open.length ? `<ul class="shift-list" id="open-shifts">${rows(open)}</ul>` : ""}
        ${waiting.length ? `<section class="section waitlist-section" aria-labelledby="waitlist-options-title"><h2 id="waitlist-options-title"><strong class="record-count">${waiting.length}</strong> ${waiting.length === 1 ? "shift with a waitlist" : "shifts with waitlists"}</h2><ul class="shift-list" id="waitlist-options">${rows(waiting)}</ul></section>` : ""}`
    }</section>`
  } `;
}

function vShifts(u) {
  const records = state.regs
    .filter(r => r.userId === u.id)
    .map(r => ({ r, e: eventById(r.eventId) }))
    .filter(x => x.e);
  const up = records
    .filter(({ r, e }) => r.status === "registered" && !eventHasEnded(e))
    .sort((a, b) => byDate(a.e, b.e));
  const wait = records
    .filter(({ r, e }) => r.status === "waitlist" && !eventHasEnded(e))
    .sort((a, b) => byDate(a.e, b.e));
  const past = records
    .filter(({ r, e }) => eventHasEnded(e) || r.status === "attended" || r.status === "no-show")
    .sort((a, b) => byDate(b.e, a.e));
  const status = {
    registered: "Awaiting check-in",
    attended: "Attended",
    "no-show": "Missed",
    waitlist: "Waitlisted",
    cancelled: "Cancelled",
  };
  return `<header class="head"><h1>My Schedule</h1></header>
  <section class="section" aria-labelledby="upcoming-shifts-title">
    <div class="spread"><h2 id="upcoming-shifts-title">Upcoming events${up.length ? ` <strong class="record-count">${up.length}</strong>` : ""}</h2>${up.length ? listCalToggle(ui.shifts.mode, "shifts") : ""}</div>
    ${
      !up.length
        ? `<p class="empty">No upcoming shifts. <a href="#find" data-act="nav" data-v="find">Find opportunities</a></p>`
        : ui.shifts.mode === "calendar"
          ? calendarView(
              up.map(x => x.e),
              e => calChip(e, "mine", "Signed up")
            )
          : `<ol id="upcoming-shifts" class="shift-list">${up.map(({ r, e }) => shiftRow(e, shiftCancellationButton(r), '<strong class="shift-confirmed">Signed up</strong>')).join("")}</ol>`
    }
  </section>
  ${wait.length ? `<section class="section"><h2>Waitlist <strong class="record-count">${wait.length}</strong></h2><ul class="shift-list">${wait.map(({ r, e }) => shiftRow(e, shiftCancellationButton(r), `<span class="small muted">${waitlistPosition(r) ? "#" + waitlistPosition(r) + " in line" : "Waiting for a spot"}</span>`)).join("")}</ul></section>` : ""}
  <section class="section" aria-labelledby="past-shifts-title"><h2 id="past-shifts-title">Recent shifts</h2>
    ${
      past.length
        ? `<ol class="shift-list">${past
            .slice(0, 3)
            .map(({ r, e }) =>
              shiftRow(e, "", `<strong class="shift-status">${status[r.status] || ""}</strong>`)
            )
            .join("")}</ol>`
        : `<p class="muted">No past shifts yet.</p>`
    }</section>`;
}

const outsideRows = uid =>
  state.hourLogs
    .filter(l => l.userId === uid && l.status === "approved")
    .map(l => ({
      r: {
        hours: l.hours,
        supervisorEmail: l.source !== "coordinator" && !V.email(l.contact || "") ? l.contact : "",
      },
      e: {
        clubId: l.clubId,
        serviceContact: l.serviceContact,
        date: l.date,
        start: "00:00",
        title: `${l.place} (outside service)`,
        category: "Outside service",
        location: l.place,
      },
    }));

function serviceLedger(rows, label) {
  const actions = rows.some(row => row.action);
  return `<div class="tablewrap service-table" tabindex="0" role="region" aria-label="${esc(label)}">
    <table role="table"><caption class="sr-only">${esc(label)}</caption>
      <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Date</th><th scope="col" role="columnheader">Service</th><th scope="col" role="columnheader">Organizer email</th>
        <th scope="col" role="columnheader" class="num">Hours</th><th scope="col" role="columnheader">Status</th>${actions ? '<th scope="col" role="columnheader">Action</th>' : ""}</tr></thead>
      <tbody role="rowgroup">${rows
        .map(
          row => `<tr role="row">
        <td role="cell"><time datetime="${esc(row.date)}">${fmtDate(row.date, { month: "short", day: "numeric", year: "numeric" })}</time></td>
        <th scope="row" role="rowheader"><strong>${esc(row.title)}</strong>${row.source ? `<span class="sub">${esc(row.source)}</span>` : ""}
          ${row.note ? `<span class="sub">${esc(row.note)}</span>` : ""}</th>
        <td role="cell">${row.email ? emailLink(row.email) : '<span class="muted">Unavailable</span>'}</td>
        <td role="cell" class="num">${fmtH(row.hours)}</td>
        <td role="cell"><strong class="service-status ${row.tone}">${esc(row.status)}</strong></td>
        ${actions ? `<td role="cell">${row.action || ""}</td>` : ""}</tr>`
        )
        .join("")}</tbody>
    </table>
  </div>`;
}

function monthlyService(rows) {
  const months = new Map();
  for (const { r, e } of rows) {
    const key = monthKey(e.date),
      item = months.get(key) || { events: 0, outside: 0 };
    if (e.category === "Outside service") item.outside += r.hours;
    else item.events += r.hours;
    months.set(key, item);
  }
  if (!months.size) return "";
  return `<details class="disclosure" id="service-by-month"><summary>Monthly breakdown</summary>
    <div class="tablewrap"><table><caption class="sr-only">Verified hours by month and source</caption>
      <thead><tr><th>Month</th><th class="num">Events</th><th class="num">Outside service</th><th class="num">Total hours</th></tr></thead>
      <tbody>${[...months].map(([key, item]) => `<tr><th scope="row">${fmtDate(key + "-01", { month: "long", year: "numeric" })}</th><td class="num">${fmtH(item.events)}</td><td class="num">${fmtH(item.outside)}</td><td class="num"><strong>${fmtH(item.events + item.outside)}</strong></td></tr>`).join("")}</tbody></table></div></details>`;
}

function vHours(u) {
  const goal = personalHourGoal(u);
  const attended = state.regs
    .filter(r => r.userId === u.id && r.status === "attended")
    .map(r => ({ r, e: r.serviceEvent || eventById(r.eventId) }))
    .filter(x => x.e);
  const rs = attended.concat(outsideRows(u.id)).sort((a, b) => byDate(b.e, a.e)),
    total = sum(rs.map(x => x.r.hours));
  const history = rs.map(({ r, e }) => ({
    date: e.date,
    title: e.title,
    source: e.category === "Outside service" ? clubById(e.clubId)?.name : e.location,
    email: publishedEventEmail(e) || r.supervisorEmail || "",
    hours: r.hours,
    status: "Confirmed",
    tone: "good",
  }));
  const visible = ui.shifts.allHours ? history : history.slice(0, 5);
  ui.csv = {
    name: `volunteer-hours-${u.name.toLowerCase().replace(/\s+/g, "-")}.csv`,
    build: () =>
      hoursCSV(
        ["Date", "Event", "Cause", "Location", "Hours"],
        [
          ...rs.map(({ r, e }) => [
            [e.date, e.title, e.category, e.location, r.hours],
            publishedEventEmail(e),
          ]),
          [["", "", "", "Total", total]],
        ]
      ),
  };
  return `<header class="head"><h1>My hours</h1>${rs.length ? hoursExport() : ""}</header>
  <section class="hours-overview" aria-labelledby="verified-hours-title">
    <div><h2 id="verified-hours-title">Verified service</h2><p class="hours-total"><strong class="num">${fmtH(total)}</strong> hours</p>
      ${rs.length ? "" : '<p class="muted small">Hours appear after an organizer records your attendance or a club officer approves outside service.</p>'}</div>
    <div class="hours-goal"><p>Personal goal <strong>${goal} hours</strong></p>
      ${progressMeter(total, goal, "Personal service hour goal", "progressbar", `${fmtH(total)} of ${goal} hours`)}
      <a href="#profile" data-act="nav" data-v="profile">Edit personal goal</a>
    </div>
  </section>
  ${monthlyService(rs)}
  ${
    history.length
      ? `<section class="section" aria-labelledby="service-history-title">
    <h2 id="service-history-title">Service record</h2>
    <div id="hours-record">${serviceLedger(visible, "Verified service record")}</div>
    ${
      history.length > 5
        ? `<button type="button" id="hours-expand" class="linkbtn" data-act="toggleHoursHistory"
      aria-expanded="${!!ui.shifts.allHours}" aria-controls="hours-record">
      ${ui.shifts.allHours ? "Show fewer entries" : `Show all ${history.length} entries`} ${icon("chevron")}</button>`
        : ""
    }
  </section>`
      : ""
  }`;
}

function vProfile(u) {
  return `<header class="head"><h1>Profile</h1></header>
  <div class="profile-content">
    <form id="profileForm" class="stack" novalidate>
      <h2>Contact details</h2>
      <div class="grid2">
        <div class="field"><label for="p-name">Full name</label><input id="p-name" name="name" autocomplete="name" maxlength="80" value="${esc(u.name)}"><span class="ferr" id="e-name"></span></div>
        ${zipField("p-location", u.zip || "", "ZIP code")}
        <div class="field"><label for="p-email">Contact email</label><input id="p-email" name="contactEmail" type="email" autocomplete="email" maxlength="254" value="${esc(u.contactEmail || "")}" aria-describedby="contact-email-hint e-contactEmail"><small class="muted" id="contact-email-hint">Event organizers can use it to reach you. Your sign-in email stays the same.</small><span class="ferr" id="e-contactEmail"></span></div>
        <div class="field"><label for="p-phone">Phone number</label><input id="p-phone" name="phone" type="tel" autocomplete="tel" maxlength="30" value="${esc(u.phone || "")}" aria-describedby="contact-phone-hint e-phone"><small class="muted" id="contact-phone-hint">Shared with organizers on new sign-ups.</small><span class="ferr" id="e-phone"></span></div>
      </div>
      <fieldset class="profile-goal">
        <legend>Personal service goal</legend>
        <div class="field"><label for="p-hour-goal">Goal (hours)</label><input id="p-hour-goal" type="number" name="hourGoal"
          min="1" max="10000" step="1" value="${personalHourGoal(u)}" aria-describedby="goal-help e-hourGoal">
          <span class="ferr" id="e-hourGoal"></span></div>
        <p id="goal-help" class="muted small">Your verified hours count toward this goal. Clubs set their own goals separately.</p>
      </fieldset>
      <p class="formerr" role="alert"></p>
      <div><button class="btn" type="submit">Save profile</button></div>
    </form>
    <section class="profile-section"><h2>Account</h2>
      ${u.guest ? guestSaveCard() : ""}
      <div class="row profile-account-actions">
        ${u.guest ? "" : '<button class="btn secondary" type="button" data-act="changePassword" aria-haspopup="dialog">Change password</button>'}
        <button class="btn secondary" type="button" data-act="logout">${ui.demo ? "Exit demo" : "Sign out"}</button>
        <button class="btn secondary profile-delete" type="button" data-act="deleteAccountReview" aria-haspopup="dialog">${u.guest ? "Delete guest account" : "Delete account"}</button>
      </div>
    </section>
  </div>`;
}
