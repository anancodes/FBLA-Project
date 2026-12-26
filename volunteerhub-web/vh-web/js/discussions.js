"use strict";

const discussionState = {uid:null, clubUpdates:[], error:""};

function localDiscussionRequest(action,input,user){
  if (action === "clubAnnouncementList") return (state.clubUpdates || [])
    .filter(update => membershipOf(update.clubId,user.id)).sort((a,b) => b.at.localeCompare(a.at));
  if (action === "postClubAnnouncement"){
    const {clubId,body,requestId} = input, club = clubById(clubId);
    if (!club || isOpenClub(club) || club.archived || !membershipOf(clubId,user.id) || !isClubManager(clubId,user)){
      throw {workspaceMessage:"Only club coordinators can post a club announcement."};
    }
    const updates = state.clubUpdates ||= [], id = user.id + "_" + requestId;
    if (!updates.some(update => update.id === id)) updates.push({id,clubId,clubName:club.name,from:user.name,body,at:new Date().toISOString()});
    save();
    return {id};
  }
}

async function requestDiscussion(action,input = {}){
  const user = currentUser();
  if (!user || user.guest || Cloud.pendingProfile) throw {workspaceMessage:"Sign in to use Discussions."};
  return DB.live ? Cloud.workspace(action,input) : localDiscussionRequest(action,input,user);
}

function clearDiscussionClub(id){
  discussionState.clubUpdates = discussionState.clubUpdates.filter(update => update.clubId !== id);
}

async function refreshDiscussions(more=false){
  const user = currentUser();
  if (ui.view !== "news" || !user || user.guest || Cloud.pendingProfile) return;
  if (discussionState.pending === user.id || (DB.live && document.hidden)) return;
  const request = discussionState.request = Symbol();
  discussionState.pending = user.id;
  const wait = setTimeout(()=>{
    if (current() && ui.view === "news"){ discussionState.loading = true; render(); }
  },LOADING_DELAY);
  const current = () => discussionState.request === request && currentUser()?.id === user.id;
  try {
    const result = await requestDiscussion("clubAnnouncementList",more?{cursor:discussionState.cursor}:{});
    const updates=Array.isArray(result)?result:result.items;
    if (current()){
      Object.assign(discussionState,{uid:user.id,clubUpdates:more?[...discussionState.clubUpdates,...updates]:updates,cursor:result.cursor,error:""});
      if(DB.live && ui.view==="news") readNotices([],[],updates.filter(u=>!u.read).map(u=>u.id));
    }
  } catch(error){
    if (current()) Object.assign(discussionState,{uid:user.id,clubUpdates:more ? discussionState.clubUpdates : [],error:Cloud.friendly(error)});
  }
  clearTimeout(wait);
  if (discussionState.request === request){
    discussionState.pending = null;
    discussionState.loading = false;
  }
  if (current() && ui.view === "news") render();
}

function announcementClubs(user){
  return managedClubs(user).filter(club => !isOpenClub(club) && !club.archived && membershipOf(club.id,user.id));
}

function canSendUpdates(user){
  return DB.isVerifiedCoordinator(user) || managedClubs(user).some(club => !club.archived);
}

function eventUpdateOptions(){
  return state.events.filter(canEditEvent).sort(byDate);
}

function discussionsView(user){
  const feed = discussionState.uid === user.id ? discussionState : null;
  const updates = (feed?.clubUpdates || []).filter(update => membershipOf(update.clubId,user.id));
  return `<header class="head"><h1>Inbox</h1></header>
    <div class="discussion-column">
      ${discussionState.pending === user.id && discussionState.loading ? '<p class="load-status load-inline" role="status">Checking for club announcements…</p>'
        : feed?.error ? `<p class="formerr" role="alert">Club announcements unavailable. ${esc(feed.error)}</p><div><button class="btn secondary" data-act="retryInbox">Try again</button></div>` : ""}
      ${volunteerInbox(user,updates)}
      ${feed?.cursor ? '<div><button class="btn secondary" data-act="moreClubUpdates">Load older club announcements</button></div>' : ""}
    </div>`;
}

function updatesView(user){
  const clubs = announcementClubs(user), events = eventUpdateOptions();
  return `<header class="head"><h1>Send updates</h1>
      ${events.length ? '<button id="inbox-compose" type="button" class="btn" data-act="composeAnnouncement" aria-haspopup="dialog">Send event update</button>' : ""}
    </header>
    <div class="discussion-column">
      ${!events.length ? '<p class="muted">Create an event in <a href="#events" data-act="nav" data-v="events">Event management</a> to send updates to its volunteers.</p>' : ""}
      ${coordinatorInbox(user)}
      ${clubs.length ? `<section aria-labelledby="club-announcements-title"><h2 id="club-announcements-title">Club announcements</h2>
        <p class="muted small">Share news with all members of one club.</p>
        ${clubs.map(club => `<div class="spread update-row"><strong>${esc(club.name)}</strong>
          <button class="btn secondary sm" data-act="clubBroadcast" data-id="${esc(club.id)}" aria-haspopup="dialog"
            aria-label="Post announcement for ${esc(club.name)}">Post announcement</button></div>`).join("")}</section>` : ""}
    </div>`;
}

function openClubBroadcast(id){
  const club = clubById(id);
  if (!club || isOpenClub(club) || club.archived || !membershipOf(id,currentUser().id) || !isClubManager(id)) return;
  openModal(`<div class="spread"><h2>Announcement for ${esc(club.name)}</h2></div>
    <form id="clubBroadcastForm" class="stack" data-scope="${id}" novalidate>
      <div class="field"><label for="broadcast-body">Message to all members</label>
        <textarea id="broadcast-body" name="body" rows="4" maxlength="2000" required aria-describedby="e-body"></textarea><span class="ferr" id="e-body"></span></div>
      <div class="row"><button type="button" class="btn secondary" data-act="close">Cancel</button>
        <button type="submit" class="btn" aria-haspopup="dialog">Review announcement</button></div>
    </form>`,{dismissOnBackdrop:false});
}

function saveDiscussion(form){
  const body = form.elements.body.value.trim(), clubId = asId(form.dataset.scope);
  if (!showErrors(form,{body:V.text(body,"the message",1,2000,true)})) return;
  if (form.sendKey !== body){ form.sendKey = body; form.sendID = crypto.randomUUID(); }
  const key = `discussion:${form.sendID}`;
  openConfirmation({title:"Post this announcement?",detail:"Every current club member can read this in Discussions.",
    content:`<p class="confirmation-message">${esc(body)}</p>`,label:"Post announcement",key,opener:form.querySelector('[type="submit"]')},
    trigger => runPending(key,"Posting announcement…",trigger,
      () => requestDiscussion("postClubAnnouncement",{clubId,body,requestId:form.sendID}),
      () => { closeModal(); toast("Club announcement posted."); render(); },
      error => confirmationError(trigger,Cloud.friendly(error))));
}

// Refresh on entry and return to the tab. Never poll every club in background tabs.
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshDiscussions(); });
