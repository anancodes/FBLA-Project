/* The shared inbox presents announcements and personal updates in reading order. */
"use strict";

function reach(a) {
  if (Number.isInteger(a.recipientCount)) return a.recipientCount;
  if (Array.isArray(a.recipientIds)) return a.recipientIds.length;
  return new Set([...activeRegs(+a.audience), ...waitlistFor(+a.audience)].map(r => r.userId)).size;
}

function audienceLabel(a) {
  if (a.audience === "all") return "All volunteers";
  const e = eventById(+a.audience);
  return e
    ? `Volunteers for ${e.title} (${fmtDate(e.date, { month: "short", day: "numeric" })})`
    : a.eventTitle
      ? `Volunteers for ${a.eventTitle}`
      : "Event volunteers";
}

function announcementMessage(a) {
  return {
    key: `announcement-${a.id}`,
    title: a.title,
    body: a.body,
    at: a.at,
    sender: a.senderName || userById(a.authorId).name,
    audience: audienceLabel(a),
    type: a.audience === "all" ? "Announcement" : "Event update",
  };
}

function inboxMessage(m) {
  const date = new Date(m.at);
  const day = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const meta = `<span class="message-meta">${esc(m.type)} · ${esc(m.sender)}</span>`;
  if (!m.body)
    return `<div class="message${m.unread ? " unread" : ""}"><div class="message-note">
    <span class="message-subject"><strong>${m.unread ? '<span class="sr-only">New: </span>' : ""}${esc(m.title)}</strong>${meta}</span>
    <time datetime="${esc(m.at)}">${esc(day)}</time></div></div>`;
  return `<details class="message${m.unread ? " unread" : ""}" id="message-${esc(m.key)}">
    <summary>
      <span class="message-subject">
        <strong>${m.unread ? '<span class="unread-dot" aria-hidden="true"></span><span class="sr-only">New: </span>' : ""}${esc(m.title)}</strong>
        ${meta}
      </span>
      <time datetime="${esc(m.at)}"><span>${esc(day)}</span><span class="message-time">${esc(time)}</span></time>
      ${icon("chevron", "message-chevron")}
    </summary>
    <div class="message-content">
      <p class="message-body">${esc(m.body)}</p>
      ${m.audience ? `<p class="message-audience">To ${esc(m.audience)}</p>` : ""}
      ${m.actions || ""}
    </div>
  </details>`;
}

function inboxList(messages, heading, id, empty) {
  return `<section class="inbox-list" aria-labelledby="${id}">
    <div class="inbox-list-head"><h2 id="${id}">${heading}</h2></div>
    <div class="message-list">${messages.length ? messages.map(inboxMessage).join("") : `<p class="empty inbox-empty">${empty}</p>`}</div>
  </section>`;
}

function volunteerInbox(u, clubUpdates = []) {
  const seen = ui.newsSeen || readSet(u.id);
  const messages = announcementsFor(u)
    .map(a => ({ ...announcementMessage(a), unread: !seen.has(a.id) }))
    .concat(
      clubUpdates.map(update => ({
        key: `club-${update.id}`,
        title: update.clubName,
        body: update.body,
        unread: update.read === false,
        at: update.at,
        sender: update.from,
        type: "Club announcement",
      }))
    )
    .concat(
      noticesFor(u.id).map(n => ({
        key: `update-${n.id}`,
        title: n.text,
        body: n.body || "",
        at: n.at,
        sender: "Altruit",
        type: n.kind === "hourReminder" ? "Hour reminder" : "Notification",
        unread: !!ui.newNotices?.has(n.id),
      }))
    )
    .sort((a, b) => b.at.localeCompare(a.at));
  const fresh = messages.filter(m => m.unread).length;
  return inboxList(
    messages,
    `Recent messages${fresh ? ` <span class="inbox-new">${fresh} new this visit</span>` : ""}`,
    "inbox-list-title",
    "No messages yet. Event updates, club announcements, and hour reminders will appear here."
  );
}

function coordinatorInbox(u) {
  const messages = state.announcements
    .filter(a => a.authorId === u.id && a.audience !== "all")
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(a => {
      const total = reach(a);
      return {
        ...announcementMessage(a),
        actions: `<div class="message-actions">
      <span>Reaches <strong>${total}</strong> ${total === 1 ? "volunteer" : "volunteers"}</span>
      ${armBtn(`ann:${a.id}`, "Delete", "Confirm delete")}
    </div>`,
      };
    });
  return inboxList(
    messages,
    "Sent event updates",
    "posted-announcements-title",
    "Updates you send to event volunteers will appear here."
  );
}

function announcementForm(eventId) {
  const upcoming = eventUpdateOptions();
  return `<form id="annForm" class="announcement-form" novalidate>
    <h2>Send event update</h2>
    <div class="announcement-audience field">
      <label for="an-aud">Event</label>
      <select id="an-aud" name="audience" aria-describedby="an-aud-help e-audience" required>
        <option value="">Choose an event</option>
        ${upcoming.map(e => `<option value="${esc(e.id)}"${e.id === eventId ? " selected" : ""}>${esc(e.title)} (${fmtDate(e.date)})</option>`).join("")}
      </select>
      <small id="an-aud-help" class="muted">This goes to signed-up and waitlisted volunteers with Altruit accounts. Use the event roster to email guests separately.</small>
      <span class="ferr" id="e-audience"></span>
    </div>
    <div class="field">
      <label for="an-title">Headline</label>
      <input id="an-title" name="title" maxlength="100" placeholder="e.g. Parking change for Saturday" aria-describedby="e-title">
      <span class="ferr" id="e-title"></span>
    </div>
    <div class="field">
      <label for="an-body">Message</label>
      <textarea id="an-body" name="body" rows="5" maxlength="3000" placeholder="What do volunteers need to know?" aria-describedby="e-body"></textarea>
      <span class="ferr" id="e-body"></span>
    </div>
    <div class="announcement-actions">
      <button class="btn secondary" type="button" data-act="close">Cancel</button>
      <button class="btn" type="submit" aria-haspopup="dialog">Review update</button>
    </div>
  </form>`;
}
