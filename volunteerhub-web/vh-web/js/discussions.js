"use strict";

const discussionState = {uid:null,threads:[],clubUpdates:[],messages:null,error:"",busy:false};
const discussionReg = r => ["registered","attended","no-show"].includes(r.status);
const discussionEventActive = e => e && addCalendarDays(e.date,7) >= TODAY;
function addCalendarDays(date,days){
  const value = parseDate(date);
  value.setDate(value.getDate()+days);
  return iso(value);
}
function localDiscussionPeers(kind,id,user){
  if (kind === "club"){
    const club = clubById(id);
    if (!club || club.archived || !membershipOf(id,user.id)) return [];
    return clubMembers(id).filter(m => m.userId !== user.id && m.email)
      .map(m => ({id:m.userId,name:memberName(m.userId)}));
  }
  const e = eventById(id);
  if (!discussionEventActive(e)) return [];
  const peers = [];
  if (canManageEvent(e)) peers.push(...state.regs.filter(r => r.eventId === id && discussionReg(r)).map(r => r.userId));
  if (state.regs.some(r => r.userId === user.id && r.eventId === id && discussionReg(r))) peers.push(e.postedBy);
  return [...new Set(peers)].flatMap(uid => {
    const peer = state.users.find(p => p.id === uid);
    return peer && !peer.guest && uid !== user.id ? [{id:uid,name:peer.name}] : [];
  });
}

function localDiscussionRequest(action,input,user){
  const discussions = state.discussions ||= [];
  const visible = thread => thread.participants.includes(user.id) && (thread.kind !== "club" || membershipOf(thread.scopeId,user.id));
  const scopeName = (kind,id) => kind === "club" ? clubById(id)?.name : eventById(id)?.title;
  if (action === "discussionList") return discussions.filter(visible).sort((a,b) => b.at.localeCompare(a.at));
  if (action === "clubAnnouncementList") return (state.clubUpdates || [])
    .filter(update => membershipOf(update.clubId,user.id)).sort((a,b) => b.at.localeCompare(a.at));
  if (action === "postClubAnnouncement"){
    const {clubId,body,requestId} = input, club = clubById(clubId);
    if (!club || club.archived || !membershipOf(clubId,user.id) || !isClubManager(clubId,user)){
      throw {workspaceMessage:"Only club coordinators can post a club announcement."};
    }
    const updates = state.clubUpdates ||= [], id = user.id + "_" + requestId;
    if (!updates.some(update => update.id === id)) updates.push({id,clubId,clubName:club.name,from:user.name,body,at:new Date().toISOString()});
    save();
    return {id};
  }
  if (action === "discussionMessages"){
    const thread = discussions.find(t => t.id === input.id && visible(t));
    if (!thread) return {messages:[],canReply:false};
    return {messages:thread.messages,canReply:localDiscussionPeers(thread.kind,thread.scopeId,user).some(p=>thread.participants.includes(p.id))};
  }
  if (action === "discussionTargets"){
    const subjects = [...clubsOf(user.id).filter(c=>!c.archived).map(c=>({kind:"club",id:c.id,title:c.name})),
      ...state.events.filter(discussionEventActive).map(e=>({kind:"event",id:e.id,title:e.title}))];
    return {targets:subjects.flatMap(({kind,id,title})=>localDiscussionPeers(kind,id,user)
      .map(p=>({...p,kind,scopeId:id,scope:title}))),
      broadcasts:subjects.filter(({kind,id})=>kind==="club" ? isClubManager(id,user) : canManageEvent(eventById(id)))};
  }
  const {kind,scopeId,to,body,requestId,audience} = input;
  const peers = localDiscussionPeers(kind,scopeId,user);
  if (action === "discussionRecipients"){
    if (kind === "club" ? !isClubManager(scopeId,user) : !canManageEvent(eventById(scopeId))) throw {workspaceMessage:"You cannot send to this audience."};
    return kind === "event" ? peers.filter(p=>state.regs.some(r=>r.eventId===scopeId && r.userId===p.id && discussionReg(r))) : peers;
  }
  const recipients = audience ? peers.filter(p=>audience.includes(p.id)) : peers.filter(p=>p.id===to);
  if (!recipients.length) throw {workspaceMessage:"There are no eligible recipients."};
  const at = new Date().toISOString();
  let id;
  for (const peer of recipients){
    let thread = discussions.find(t=>t.kind===kind && t.scopeId===scopeId && t.participants.includes(user.id) && t.participants.includes(peer.id));
    if (!thread){
      thread = {id:workspaceCode(),kind,scopeId,scope:scopeName(kind,scopeId),participants:[user.id,peer.id],
        names:{[user.id]:user.name,[peer.id]:peer.name},messages:[]};
      discussions.push(thread);
    }
    if (!thread.messages.some(m=>m.id===requestId && m.from===user.id)){
      thread.messages.push({id:requestId,from:user.id,body,at,announcement:!!audience});
      Object.assign(thread,{last:body,at});
    }
    id = thread.id;
  }
  save();
  return {id,sent:recipients.length};
}

async function requestDiscussion(action,input = {}){
  const user = currentUser();
  if (!user || user.guest || Cloud.previewProfile) throw {workspaceMessage:"Sign in to use Discussions."};
  return DB.live ? Cloud.workspace(action,input) : localDiscussionRequest(action,input,user);
}

function clearDiscussionClub(id){
  const selected = discussionState.threads.find(thread => thread.id === ui.discussionSelected);
  discussionState.threads = discussionState.threads.filter(thread => thread.kind !== "club" || thread.scopeId !== id);
  discussionState.clubUpdates = discussionState.clubUpdates.filter(update => update.clubId !== id);
  if (selected?.kind === "club" && selected.scopeId === id){
    ui.discussionSelected = null; discussionState.messages = null;
  }
}
function visibleDiscussions(user){
  if (discussionState.uid !== user.id) return [];
  return discussionState.threads.filter(thread => thread.kind !== "club" || membershipOf(thread.scopeId,user.id));
}
async function refreshDiscussions(force = false){
  const u = currentUser();
  if (ui.view !== "news" || !u || u.guest || Cloud.previewProfile) return;
  if (discussionState.busy && !force) return;
  const request = discussionState.request = Symbol(), selected = ui.discussionSelected;
  discussionState.busy = true;
  if (discussionState.uid !== u.id){
    Object.assign(discussionState,{uid:u.id,threads:[],clubUpdates:[],messages:null,error:""});
  }
  try {
    const [threads,clubUpdates] = await Promise.all([requestDiscussion("discussionList"),requestDiscussion("clubAnnouncementList")]);
    if (discussionState.request !== request || currentUser()?.id !== u.id) return;
    discussionState.threads = threads;
    discussionState.clubUpdates = clubUpdates;
    if (selected && threads.some(thread=>thread.id===selected)){
      const messages = await requestDiscussion("discussionMessages",{id:selected});
      if (discussionState.request === request && ui.discussionSelected === selected) discussionState.messages = {id:selected,...messages};
    }
    if (discussionState.request === request) discussionState.error = "";
  } catch (error){
    if (discussionState.request === request){
      discussionState.threads = [];
      discussionState.clubUpdates = [];
      discussionState.messages = null;
      discussionState.error = Cloud.friendly(error);
    }
  } finally {
    if (discussionState.request === request){
      discussionState.busy = false;
      if (ui.view === "news" && currentUser()?.id === u.id) render();
    }
  }
}
function openDiscussion(id){
  ui.discussionSelected = id;
  render();
  refreshDiscussions(true);
  $("#discussion-thread-heading")?.focus();
}
function discussionsView(u){
  const canChat = !u.guest && !Cloud.previewProfile;
  const threads = canChat ? visibleDiscussions(u) : [];
  const current = threads.find(t=>t.id === ui.discussionSelected);
  const peer = t => t.names[t.participants.find(id=>id!==u.id)] || "Member";
  const active = current && discussionState.messages?.id === current.id ? discussionState.messages : null;
  const announcements = DB.isVerifiedCoordinator(u);
  const ownUpdates = volunteerInbox(u,!announcements);
  const clubUpdates = canChat && discussionState.uid === u.id
    ? discussionState.clubUpdates.filter(update => membershipOf(update.clubId,u.id)) : [];
  const clubBoard = clubUpdates.length ? `<section class="section"><h2>Club announcements</h2>
    <ul class="club-announcements">${clubUpdates.map(update => `<li><div><strong>${esc(update.clubName)}</strong>
      <time class="muted small" datetime="${esc(update.at)}">${new Date(update.at).toLocaleDateString()}</time></div>
      <p>${esc(update.body)}</p><span class="muted small">Posted by ${esc(update.from)}</span></li>`).join("")}</ul></section>` : "";
  return `<header class="head"><h1>Discussions</h1><div class="row">
    ${announcements ? '<button id="inbox-compose" type="button" class="btn secondary" data-act="composeAnnouncement" aria-haspopup="dialog">Post organization update</button>' : ""}
    ${canChat ? '<button class="btn" type="button" data-act="discussionCompose" aria-haspopup="dialog">New message</button>' : ""}</div></header>
    ${canChat ? `<div class="discussion-layout${current ? " has-discussion" : ""}">
      <section class="discussion-list" aria-labelledby="discussion-list-heading">
        <h2 id="discussion-list-heading">Conversations</h2>
        ${discussionState.error ? `<p class="formerr" role="alert">${esc(discussionState.error)}</p>` : ""}
        ${threads.length ? `<ul>${threads.map(t=>`<li><button type="button" class="discussion-link" data-act="discussionOpen" data-v="${esc(t.id)}"
          ${t.id===current?.id ? 'aria-current="true"' : ""}><strong>${esc(peer(t))}</strong><small>${esc(t.scope)}</small><span>${esc(t.last.slice(0,90))}</span></button></li>`).join("")}</ul>`
          : '<p class="muted">Start a conversation with a club member or an event organizer.</p>'}
      </section>
      ${current ? `<section class="discussion-thread" aria-labelledby="discussion-thread-heading">
        <button class="linkbtn discussion-back" type="button" data-act="discussionClose">Back to conversations</button>
        <header><h2 id="discussion-thread-heading" tabindex="-1">${esc(peer(current))}</h2><p class="muted">${esc(current.scope)}</p></header>
        ${active ? `<ol class="discussion-messages">${active.messages.map(m=>`<li${m.from===u.id ? ' class="own-message"' : ""}>
          <div><strong>${m.from===u.id ? "You" : esc(peer(current))}</strong>
          ${m.announcement ? '<span class="muted small">Announcement</span>' : ""}</div>
          <p>${esc(m.body)}</p><time class="muted small" datetime="${esc(m.at)}">${esc(new Date(m.at).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}))}</time>
        </li>`).join("")}</ol>${active.canReply ? discussionForm("", current.kind,current.scopeId,current.participants.find(id=>id!==u.id)) :
        '<p class="muted">Replies are closed for this conversation.</p>'}` : '<p role="status" class="muted">Loading conversation…</p>'}
      </section>` : ""}
    </div>` : '<p class="muted">Use a verified account to send messages.</p>'}
    ${clubBoard}
    <details class="disclosure" id="discussion-updates"${!threads.length ? " open" : ""}><summary>Announcements and shift updates</summary>
      <div class="discussion-updates">${ownUpdates}${announcements ? coordinatorInbox(u) : ""}</div>
    </details>`;
}

function discussionForm(people = "", kind = "", id = "", to = ""){
  const options = Array.isArray(people)
    ? `<div class="field"><label for="disc-target">To</label><select id="disc-target" name="target" required aria-describedby="e-target">
      <option value="">Choose a person</option>${people.map(p=>`<option value="${esc(JSON.stringify([p.kind,p.scopeId,p.id]))}">${esc(p.name)} · ${esc(p.scope)}</option>`).join("")}
      </select><span id="e-target" class="ferr"></span></div>` : "";
  return `<form id="discussionForm" class="stack" data-kind="${kind}" data-scope="${id}" data-to="${esc(to)}" novalidate>
    ${options}<div class="field"><label for="disc-body">Message</label><textarea id="disc-body" name="body" rows="3" maxlength="2000" required aria-describedby="e-body"></textarea>
    <span id="e-body" class="ferr"></span></div><p class="formerr" role="alert" id="disc-error"></p>
    <div class="row"><button type="submit" class="btn">Send message</button></div></form>`;
}
async function openDiscussionComposer(){
  const user = currentUser();
  try {
    const {targets,broadcasts} = await requestDiscussion("discussionTargets");
    if (user?.id !== currentUser()?.id || ui.view !== "news") return;
    openModal(`<div class="spread"><h2>New message</h2><button class="btn secondary sm" type="button" data-act="close">Close</button></div>
    ${targets.length ? discussionForm(targets.sort((a,b)=>a.name.localeCompare(b.name))) : '<p class="muted">Join a club or register for an event to start a conversation.</p>'}
    ${broadcasts.length ? `<details class="disclosure"><summary>Send an announcement</summary><ul class="broadcast-choices">
      ${broadcasts.map(s=>`<li><button class="linkbtn" type="button" data-act="${s.kind === "club" ? "clubBroadcast" : "eventBroadcast"}" data-id="${s.id}">${esc(s.title)}</button></li>`).join("")}</ul></details>` : ""}`,{dismissOnBackdrop:false});
  } catch(error){ toast(Cloud.friendly(error),"bad"); }
}
async function openDiscussionBroadcast(kind,id){
  const user = currentUser(), scope = kind === "club" ? clubById(id)?.name : eventById(id)?.title;
  if (!scope) return;
  try {
    const people = await requestDiscussion("discussionRecipients",{kind,scopeId:id});
    if (user?.id !== currentUser()?.id) return;
    openModal(`<div class="spread"><h2>Announcement for ${esc(scope)}</h2><button class="btn secondary sm" type="button" data-act="close">Close</button></div>
      ${kind === "club" || people.length ? `<form id="clubBroadcastForm" class="stack" data-kind="${kind}" data-scope="${id}" novalidate>
      <fieldset class="broadcast-fieldset"><legend>Recipients</legend>
        ${kind === "club" ? '<label class="toggle-inline"><input type="radio" name="scope" value="public" checked> Club announcement · visible to every member</label>' : ""}
        ${people.length ? `<label class="toggle-inline"><input type="radio" name="scope" value="all" ${kind === "event" ? "checked" : ""}> Private message to everyone eligible (${people.length})</label>
        <label class="toggle-inline"><input type="radio" name="scope" value="selected"> Private message to selected people</label>
        <details class="disclosure"><summary>Choose people</summary><div class="broadcast-options">${people.map(p=>`<label class="toggle-inline">
          <input type="checkbox" name="person" value="${esc(p.id)}">${esc(p.name)}</label>`).join("")}</div></details>` : ""}
        <p class="formerr" id="disc-error" role="alert"></p>
      </fieldset>
      <div class="field"><label for="broadcast-body">Message</label><textarea id="broadcast-body" name="body" rows="4" maxlength="2000" required aria-describedby="e-body"></textarea><span class="ferr" id="e-body"></span></div>
      <div class="row"><button type="submit" class="btn" aria-haspopup="dialog">Review announcement</button></div></form>`
      : '<p class="muted">There are no eligible recipients for this announcement.</p>'}`,{dismissOnBackdrop:false});
    const form = $("#clubBroadcastForm");
    if (form) form.allRecipients = people.map(p=>p.id);
  } catch(error){ toast(Cloud.friendly(error),"bad"); }
}

function saveDiscussion(form){
  const data = new FormData(form), body = String(data.get("body") || "").trim();
  const broadcast = form.id === "clubBroadcastForm", opener = form.querySelector('[type="submit"]');
  let {kind,scope,to} = form.dataset;
  if (data.get("target")) [kind,scope,to] = JSON.parse(data.get("target"));
  const isClubAnnouncement = broadcast && kind === "club" && data.get("scope") === "public";
  const audience = broadcast && !isClubAnnouncement ? (data.get("scope") === "all" ? form.allRecipients : data.getAll("person").map(asId)) : null;
  if (!showErrors(form,{body:V.text(body,"the message",1,2000,true),target:!broadcast && !to ? "Choose a person." : ""})) return;
  const status = form.querySelector("#disc-error");
  if (broadcast && !isClubAnnouncement && !audience?.length){ status.textContent = "Choose at least one person."; return; }
  const requestKey = JSON.stringify({kind,scope,to,body,audience,isClubAnnouncement});
  if (form.sendKey !== requestKey){ form.sendKey = requestKey; form.sendID = crypto.randomUUID(); }
  const key = `discussion:${form.sendID}`;
  const send = trigger => runPending(key,"Sending…",trigger,
    () => isClubAnnouncement
      ? requestDiscussion("postClubAnnouncement",{clubId:asId(scope),body,requestId:form.sendID})
      : requestDiscussion("discussionSend",{kind,scopeId:asId(scope),to:asId(to),body,requestId:form.sendID,audience}),
    result => {
      if (form.closest("#modal")) closeModal();
      else form.reset();
      toast(isClubAnnouncement ? "Club announcement posted." : broadcast ? `Announcement sent to ${result.sent} ${result.sent === 1 ? "person" : "people"}.` : "Message sent.");
      if (!broadcast && result.id) ui.discussionSelected = result.id;
      refreshDiscussions(true);
    }, error => {
      if (broadcast) return confirmationError(trigger,Cloud.friendly(error));
      if (status.isConnected) status.textContent = Cloud.friendly(error);
    });
  if (!broadcast) return send(opener);
  openConfirmation({title:"Send this announcement?",detail:isClubAnnouncement ? "Every current member can read this in Discussions." : `Sends ${audience.length} individual ${audience.length===1 ? "message" : "messages"}.`,
    content:`<p class="confirmation-message">${esc(body)}</p>`,label:"Send announcement",key,opener},send);
}

setInterval(() => refreshDiscussions(),15000);
