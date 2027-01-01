"use strict";

const discussionState = { uid: null, clubUpdates: [], error: "" };

function localDiscussionRequest(action, input, user) {
  if (action === "clubAnnouncementList")
    return (state.clubUpdates || [])
      .filter(update => membershipOf(update.clubId, user.id))
      .sort((a, b) => b.at.localeCompare(a.at));
  if (action === "postClubAnnouncement") {
    const { clubId, body, requestId } = input,
      club = clubById(clubId);
    if (
      !club ||
      isOpenClub(club) ||
      club.archived ||
      !membershipOf(clubId, user.id) ||
      !isClubManager(clubId, user)
    ) {
      throw { workspaceMessage: "Only club coordinators can post a club announcement." };
    }
    const updates = (state.clubUpdates ||= []),
      id = user.id + "_" + requestId;
    if (!updates.some(update => update.id === id))
      updates.push({ id, clubId, clubName: club.name, from: user.name, body, at: new Date().toISOString() });
    save();
    return { id };
  }
}

async function requestDiscussion(action, input = {}) {
  const user = currentUser();
  if (!user || user.guest || Cloud.pendingProfile) throw { workspaceMessage: "Sign in to use Discussions." };
  return DB.live ? Cloud.workspace(action, input) : localDiscussionRequest(action, input, user);
}

function clearDiscussionClub(id) {
  discussionState.clubUpdates = discussionState.clubUpdates.filter(update => update.clubId !== id);
}

async function refreshDiscussions(more = false) {
  const user = currentUser();
  if (ui.view !== "news" || !user || user.guest || Cloud.pendingProfile) return;
  if (discussionState.pending === user.id || (DB.live && document.hidden)) return;
  const request = (discussionState.request = Symbol());
  discussionState.pending = user.id;
  const wait = setTimeout(() => {
    if (current() && ui.view === "news") {
      discussionState.loading = true;
      render();
    }
  }, LOADING_DELAY);
  const current = () => discussionState.request === request && currentUser()?.id === user.id;
  try {
    const result = await requestDiscussion(
      "clubAnnouncementList",
      more ? { cursor: discussionState.cursor } : {}
    );
    const updates = Array.isArray(result) ? result : result.items;
    if (current()) {
      Object.assign(discussionState, {
        uid: user.id,
        clubUpdates: more ? [...discussionState.clubUpdates, ...updates] : updates,
        cursor: result.cursor,
        error: "",
      });
      if (DB.live && ui.view === "news")
        readNotices(
          [],
          [],
          updates.filter(u => !u.read).map(u => u.id)
        );
    }
  } catch (error) {
    if (current())
      Object.assign(discussionState, {
        uid: user.id,
        clubUpdates: more ? discussionState.clubUpdates : [],
        error: Cloud.friendly(error),
      });
  }
  clearTimeout(wait);
  if (discussionState.request === request) {
    discussionState.pending = null;
    discussionState.loading = false;
  }
  if (current() && ui.view === "news") render();
}

function announcementClubs(user) {
  return managedClubs(user).filter(
    club => !isOpenClub(club) && !club.archived && membershipOf(club.id, user.id)
  );
}

function canSendUpdates(user) {
  return DB.isVerifiedCoordinator(user) || managedClubs(user).some(club => !club.archived);
}

function eventUpdateOptions() {
  return state.events.filter(canEditEvent).sort(byDate);
}

function discussionsView(user) {
  const feed = discussionState.uid === user.id ? discussionState : null;
  const updates = (feed?.clubUpdates || []).filter(update => membershipOf(update.clubId, user.id));
  return `<header class="head"><h1>Inbox</h1></header>
    <div class="discussion-column">
      ${
        discussionState.pending === user.id && discussionState.loading
          ? '<p class="load-status load-inline" role="status">Checking for club announcements…</p>'
          : feed?.error
            ? `<p class="formerr" role="alert">Club announcements unavailable. ${esc(feed.error)}</p><div><button class="btn secondary" data-act="retryInbox">Try again</button></div>`
            : ""
      }
      ${volunteerInbox(user, updates)}
      ${feed?.cursor ? '<div><button class="btn secondary" data-act="moreClubUpdates">Load older club announcements</button></div>' : ""}
    </div>`;
}

function updatesView(user) {
  const clubs = announcementClubs(user),
    events = eventUpdateOptions();
  const history = state.announcements.some(row => row.authorId === user.id && row.audience !== "all");
  return `<header class="head"><h1>Send updates</h1></header>
    <div class="compose-options">
      <section aria-labelledby="club-announcements-title">
        <h2 id="club-announcements-title">Club announcements</h2>
        <p class="muted">Send news to every member of a private club.</p>
        ${
          clubs.length
            ? `<div><button type="button" class="btn" data-act="clubBroadcast"
          data-id="${clubs.length === 1 ? esc(clubs[0].id) : ""}" aria-haspopup="dialog">Write club announcement</button></div>`
            : '<p class="muted small">Club announcements are available to managers of private clubs.</p>'
        }
      </section>
      <section aria-labelledby="event-updates-title">
        <h2 id="event-updates-title">Event updates</h2>
        <p class="muted">Notify signed-up and waitlisted volunteers about one event.</p>
        ${
          events.length
            ? '<div><button id="inbox-compose" type="button" class="btn" data-act="composeAnnouncement" aria-haspopup="dialog">Send event update</button></div>'
            : '<div><a href="#events" data-act="nav" data-v="events">Go to Event management</a></div>'
        }
      </section>
    </div>
    ${history ? `<div class="discussion-column sent-events">${coordinatorInbox(user)}</div>` : ""}`;
}

function openClubBroadcast(id) {
  const clubs = announcementClubs(currentUser());
  const club = clubs.find(item => item.id === id);
  if ((id && !club) || !clubs.length) return;
  openModal(
    `<div class="spread"><h2>${club ? `Announcement for ${esc(club.name)}` : "Write club announcement"}</h2></div>
    <form id="clubBroadcastForm" class="stack" novalidate>
      ${
        club
          ? `<input type="hidden" name="club" value="${esc(club.id)}">`
          : `<div class="field">
        <label for="broadcast-club">Club</label><select id="broadcast-club" name="club" aria-describedby="e-club">
        <option value="">Choose a club</option>${clubs.map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join("")}
        </select><span class="ferr" id="e-club"></span></div>`
      }
      <div class="field"><label for="broadcast-body">Message to all members</label>
        <textarea id="broadcast-body" name="body" rows="4" maxlength="2000" required aria-describedby="e-body"></textarea><span class="ferr" id="e-body"></span></div>
      <div class="row"><button type="button" class="btn secondary" data-act="close">Cancel</button>
        <button type="submit" class="btn" aria-haspopup="dialog">Review announcement</button></div>
    </form>`,
    { dismissOnBackdrop: false }
  );
}

function saveDiscussion(form) {
  const body = form.elements.body.value.trim(),
    clubId = asId(form.elements.club.value);
  const club = announcementClubs(currentUser()).find(item => item.id === clubId);
  if (
    !showErrors(form, {
      club: club ? "" : "Choose a club you manage.",
      body: V.text(body, "the message", 1, 2000, true),
    })
  )
    return;
  if (form.sendKey !== clubId + ":" + body) {
    form.sendKey = clubId + ":" + body;
    form.sendID = crypto.randomUUID();
  }
  const key = `discussion:${form.sendID}`;
  openConfirmation(
    {
      title: "Post this announcement?",
      subject: club.name,
      detail: "Every current club member can read this in Discussions.",
      content: `<p class="confirmation-message">${esc(body)}</p>`,
      label: "Post announcement",
      key,
      opener: form.querySelector('[type="submit"]'),
    },
    trigger =>
      runPending(
        key,
        "Posting announcement…",
        trigger,
        () => requestDiscussion("postClubAnnouncement", { clubId, body, requestId: form.sendID }),
        () => {
          closeModal();
          toast("Club announcement posted.");
          render();
        },
        error => confirmationError(trigger, Cloud.friendly(error))
      )
  );
}

// Refresh on entry and return to the tab. Never poll every club in background tabs.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshDiscussions();
});
