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
  if (!user || user.guest || Cloud.previewProfile) throw {workspaceMessage:"Sign in to use Discussions."};
  return DB.live ? Cloud.workspace(action,input) : localDiscussionRequest(action,input,user);
}

function clearDiscussionClub(id){
  discussionState.clubUpdates = discussionState.clubUpdates.filter(update => update.clubId !== id);
}

async function refreshDiscussions(more=false){
  const user = currentUser();
  if (ui.view !== "news" || !user || user.guest || Cloud.previewProfile) return;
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
    if (current()) Object.assign(discussionState,{uid:user.id,clubUpdates:[],error:Cloud.friendly(error)});
  }
  clearTimeout(wait);
  if (discussionState.request === request){
    discussionState.pending = null;
    discussionState.loading = false;
  }
  if (current() && ui.view === "news") render();
}

function discussionsView(user){
  const feed = discussionState.uid === user.id ? discussionState : null;
  const updates = (feed?.clubUpdates || []).filter(update => membershipOf(update.clubId,user.id));
  return `<header class="head"><h1>Inbox</h1></header>
    ${discussionState.pending === user.id && discussionState.loading ? '<p class="load-status load-inline">Checking club announcements…</p>'
      : feed?.error ? `<p class="formerr" role="alert">Club announcements unavailable. ${esc(feed.error)}</p><button class="btn secondary" data-act="retryInbox">Try again</button>` : ""}
    ${volunteerInbox(user,updates)}
    ${feed?.cursor?'<button class="btn secondary" data-act="moreClubUpdates">Older club announcements</button>':""}`;
}

function updatesView(user){
  const clubs = managedClubs(user).filter(c => !isOpenClub(c) && !c.archived && membershipOf(c.id,user.id));
  const organizer = DB.isVerifiedCoordinator(user);
  return `<header class="head"><h1>Send updates</h1>
    ${organizer ? '<button id="inbox-compose" type="button" class="btn" data-act="composeAnnouncement" aria-haspopup="dialog">Post organization update</button>' : ""}</header>
    ${clubs.length ? `<section><h2>Club announcements</h2>${clubs.map(c => `<div class="spread update-row"><strong>${esc(c.name)}</strong>
      <button class="btn secondary sm" data-act="clubBroadcast" data-id="${c.id}" aria-haspopup="dialog">Post announcement</button></div>`).join("")}</section>` : ""}
    ${organizer ? coordinatorInbox(user) : ""}`;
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
