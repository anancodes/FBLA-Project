"use strict";

function alertClubs(user) {
  return user ? managedClubs(user).filter(club => !club.archived) : [];
}

function hourAlertsView(user) {
  const clubs = alertClubs(user).sort((a, b) => a.name.localeCompare(b.name));
  return `<header class="head"><h1>Low-hours reminders</h1></header>
    <p class="muted">Review members below their term pace and choose who receives a private Inbox reminder.</p>
    <div class="alert-club-list">${
      clubs.length
        ? clubs
            .map(club => {
              const threshold = club.req?.alertGap ?? HourPace.defaultGap(club.req?.hours);
              return `<section class="alert-club-row">
        <div><h2>${esc(club.name)}</h2><p class="muted">${
          isOpenClub(club)
            ? "Open clubs don’t have member hour goals."
            : club.req
              ? `${fmtH(threshold)}-hour shortfall threshold`
              : "Set a term goal to review members."
        }</p></div>
        ${
          isOpenClub(club)
            ? ""
            : club.req
              ? `<button class="btn secondary" type="button" data-act="reviewHourReminders"
          data-id="${esc(club.id)}" data-operation="review-reminders:${esc(club.id)}" aria-haspopup="dialog">Review recipients</button>`
              : `<button class="btn secondary" type="button" data-act="clubGoal" data-id="${esc(club.id)}">Set hour goal</button>`
        }
      </section>`;
            })
            .join("")
        : '<p class="empty">You don’t manage any active clubs.</p>'
    }</div>`;
}

function demoHourReminders(club, user, date) {
  const rows = HourPace.reminderCandidates(
    club,
    clubMembers(club.id),
    state.events,
    state.regs,
    state.hourLogs,
    user.id,
    date
  );
  return rows.filter(
    row => !state.notices.some(notice => notice.id === `hour-reminder-${club.id}-${date}-${row.userId}`)
  );
}

function updateReminderCount(form) {
  const count = form.querySelectorAll('[name="recipient"]:checked').length;
  form.querySelector("output").textContent = count + " selected";
  if (count) form.querySelector("#hour-reminder-error").textContent = "";
}

function reviewHourReminders(id, trigger) {
  const user = currentUser(),
    club = clubById(id);
  if (!club?.req || isOpenClub(club) || club.archived || !isClubManager(id, user)) return;
  const fill = ({ date, rows }) => {
    if (ui.view !== "hour-alerts" || $("#modal").innerHTML) return;
    rows.sort((a, b) => a.name.localeCompare(b.name));
    // Show context from the existing club feed only. The server preview decides eligibility.
    const feed = [`clubHours:${id}`];
    const complete = !DB.live || (!Sync.outstanding(feed).length && !Sync.more(feed));
    const pending = complete ? HourPace.totals(club, [], [], state.hourLogs, date) : null;
    openModal(
      `<form id="hourRemindersForm" class="stack" data-club="${esc(id)}" data-date="${esc(date)}">
      <header><h2>Review recipients</h2><p>${esc(club.name)}</p></header>
      ${
        rows.length
          ? `<p>Each selected member will receive one Inbox reminder today. Only approved hours count toward the term goal.</p>
        ${complete ? "" : '<p class="muted small">Pending hours are unavailable. Check Review hours before sending.</p>'}
        <fieldset class="reminder-recipients"><legend class="sr-only">Choose members</legend>
          ${rows
            .map(
              row => `<label class="recipient">
            <input type="checkbox" name="recipient" value="${esc(row.userId)}" checked>
            <strong>${esc(row.name)}</strong>
            <span class="recipient-totals"><span><b>${fmtH(row.earned)} hrs</b> approved · ${fmtH(row.expected)} expected to date</span>
              ${pending?.get(row.userId)?.pending ? `<b>${fmtH(pending.get(row.userId).pending)} hrs awaiting approval</b>` : ""}
            </span>
          </label>`
            )
            .join("")}
        </fieldset>
        <p class="formerr" id="hour-reminder-error" role="alert"></p>
        ${progressRegion(`send-reminders:${id}`)}
        <div class="row reminder-actions">
          <output>${rows.length} selected</output>
          <button class="btn secondary" type="button" data-act="close">Cancel</button>
          <button class="btn" type="submit" data-operation="send-reminders:${esc(id)}">Send reminders</button>
        </div>`
          : '<p>There are no members eligible for a reminder today.</p><div><button class="btn secondary" type="button" data-act="close">Close</button></div>'
      }
      </form>`,
      { dismissOnBackdrop: false, focusTitle: true }
    );
  };
  if (DB.live)
    return runPending(
      `review-reminders:${id}`,
      "Checking approved hours…",
      trigger,
      () => Cloud.workspace("previewHourReminders", { clubId: id }),
      fill,
      error => toast(Cloud.friendly(error), "bad")
    );
  const date = HourPace.today();
  fill({ date, rows: demoHourReminders(club, user, date) });
}

function sendHourReminders(form) {
  const clubId = asId(form.dataset.club),
    club = clubById(clubId),
    date = form.dataset.date,
    user = currentUser();
  const userIds = [
    ...new Set(new FormData(form).getAll("recipient").map(value => (DB.live ? String(value) : asId(value)))),
  ];
  const error = form.querySelector("#hour-reminder-error");
  if (!error || !club?.req || isOpenClub(club) || club.archived || !isClubManager(clubId, user)) return;
  if (!userIds.length) {
    error.textContent = "Choose at least one member.";
    return;
  }
  error.textContent = "";
  const done = ({ sent, skipped }) => {
    if (form.isConnected) closeModal();
    toast(
      sent
        ? `Sent ${sent} ${sent === 1 ? "Inbox reminder" : "Inbox reminders"}.${skipped ? ` ${skipped} no longer eligible today.` : ""}`
        : "The selected members are no longer eligible for a reminder today."
    );
  };
  if (DB.live)
    return runPending(
      `send-reminders:${clubId}`,
      "Sending Inbox reminders…",
      form.querySelector("[type=submit]"),
      () => Cloud.workspace("sendHourReminders", { clubId, date, userIds, confirm: true }),
      done,
      err => {
        if (form.isConnected) error.textContent = Cloud.friendly(err);
      }
    );
  if (date !== HourPace.today()) {
    error.textContent = "The date changed. Review the recipients again.";
    return;
  }
  const recipients = demoHourReminders(club, user, date).filter(row => userIds.includes(row.userId));
  const at = new Date().toISOString();
  for (const row of recipients) {
    DB.add("notices", {
      id: `hour-reminder-${clubId}-${date}-${row.userId}`,
      ...HourPace.reminder(club, row.userId, row.earned, row.expected, at),
    });
  }
  save();
  render();
  done({ sent: recipients.length, skipped: userIds.length - recipients.length });
}
