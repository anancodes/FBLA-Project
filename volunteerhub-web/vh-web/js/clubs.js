/*
 * clubs.js
 * School clubs (like HOSA or NHS): members join with a code, earn hours at club events
 * and by logging outside service, and work toward an hour requirement each term.
 *
 * Data:
 *   clubs        {id, name, short, about, req:{hours, label, start, end}, createdBy}
 *   memberships  {id:"clubId_userId", clubId, userId, role:"member"|"officer"|"adviser", name, email, joinedAt}
 *   hourLogs     {id, clubId, userId, name, date, hours, place, activity, supervisor, contact,
 *                 status:"pending"|"approved"|"rejected", reviewedBy, reviewedAt, note}
 *   clubCodes    {clubId: "HOSA-7K2P"}  join codes, visible only to the club's managers
 * Managers (the adviser and officers) approve hours, run club events, and see member progress.
 */
"use strict";

const clubById = id => state.clubs.find(c => c.id === id);
// Open clubs have management grants only. Volunteers participate through event registrations.
const isOpenClub = club => club?.visibility === "public";
const membershipOf = (clubId, uid) => state.memberships.find(m => m.clubId === clubId && m.userId === uid);
const membershipsOf = uid => state.memberships.filter(m => m.userId === uid);
const clubsOf = uid => membershipsOf(uid).map(m => clubById(m.clubId)).filter(c => c && !isOpenClub(c));
const clubMembers = clubId => state.memberships.filter(m => m.clubId === clubId);
const MANAGER_ROLES = ["officer", "adviser"];
const CLUB_LIMIT = 4;
const canCreateClub = u => !!u && !u.guest;
const clubsCreatedBy = u => state.clubs.filter(club => club.createdBy === u.id && !club.archived);
function createClubButton(u){
  if (!canCreateClub(u)) return "";
  const count = clubsCreatedBy(u).length;
  return count < CLUB_LIMIT
    ? '<button class="btn" type="button" data-act="newClub" aria-haspopup="dialog">Create a Club</button>'
    : `<p class="muted small">${count} active clubs created. Limit of ${CLUB_LIMIT}.</p>`;
}

// Can this person run the club? Its adviser and officers can; so can site admins.
function isClubManager(clubId, u = currentUser()){
  if (!u || u.guest) return false;
  if (u.admin) return true;
  const m = membershipOf(clubId, u.id);
  return !!m && MANAGER_ROLES.includes(m.role);
}
const isAdviser = (clubId, u = currentUser()) => !!u && (u.admin || (membershipOf(clubId, u.id) || {}).role === "adviser");
const managedClubs = (u = currentUser()) => u ? state.clubs.filter(c => isClubManager(c.id, u)) : [];

// A person's name for club screens. Club records keep names, so officers can see who
// their members are even though the database hides other students' full profiles.
function memberName(uid){
  const u = state.users.find(x => x.id === uid);
  if (u) return u.name;
  const m = state.memberships.find(x => x.userId === uid);
  return m ? m.name : "Member";
}

// Can this person see a club event? Members of that club can; events without a club are for everyone.
const canSeeEvent = (e, u = currentUser()) => !e.clubId || (!clubById(e.clubId)?.archived &&
  (clubById(e.clubId)?.visibility === "public" || !!(u && membershipOf(e.clubId, u.id)) || u?.admin));

/* ----- Hours and progress ----- */
function memberTotals(club, entry = {eventHours:0, approved:0, pending:0}){
  const total = entry.eventHours + entry.approved, need = club.req?.hours || 0;
  return {...entry, total, need, pct:need ? Math.min(100, Math.round(total / need * 100)) : 0};
}
function clubHours(clubId, uid){
  const club = clubById(clubId);
  const totals = HourPace.totals(club, state.events, state.regs, state.hourLogs);
  return memberTotals(club, totals.get(uid));
}
function progressStatus(h, req){
  const pace = HourPace.progress(req, h.total);
  return {cls:pace.behind ? "warn" : pace.status === "Complete" ? "good" : "accent", text:pace.status};
}
// Approved outside hours count toward a person's overall total too.
const approvedOutsideHours = uid => sum(state.hourLogs.filter(l => l.userId === uid && l.status === "approved").map(l => l.hours));

/* ----- Join codes ----- */
function makeCode(short){
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const random = crypto.getRandomValues(new Uint8Array(12));
  const tail = [...random].map(byte => alphabet[byte % alphabet.length]).join("");
  return `${short}-${tail}`;
}
const normalizeCode = s => String(s).trim().toUpperCase().replace(/\s+/g, "");

/* ----- Actions ----- */
function joinClub(form){
  const code = normalizeCode(new FormData(form).get("code")), u = currentUser();
  if (!/^[A-Z0-9]{2,6}-([A-Z0-9]{6}|[A-Z0-9]{12})$/.test(code)) return showErrors(form, {code:"Enter the code your club gave you, like HOSA-7K2PQM."});
  const newMembership = clubId => ({id:`${clubId}_${u.id}`, clubId, userId:u.id, role:"member", name:u.name, email:u.email, joinedAt:TODAY, code});
  if (DB.live){
    let joined;
    const request = async () => {
      const id = await Cloud.findClubByCode(code);
      joined = clubById(id);
      if (!joined || joined.archived || isOpenClub(joined) || membershipOf(id, u.id)) throw new Error("Club unavailable or already joined");
      const record = newMembership(id);
      await DB.commit("memberships", [{id:record.id, record}]);
    };
    return runPending("join-club", "Joining club…", form.querySelector('[type="submit"]'), request,
      () => { render(); toast(`Welcome to ${joined.name}!`); },
      () => {
        const current = document.getElementById("joinForm");
        if (current) showErrors(current, {code:"Check your join code or look under Memberships."});
      });
  }
  const hit = Object.entries(state.clubCodes).find(([, c]) => c === code), clubId = hit ? asId(hit[0]) : null;
  const club = clubById(clubId);
  if (!club || isOpenClub(club) || club.archived) return showErrors(form, {code:"We couldn't find a club with that code. Check it with your club officers."});
  if (membershipOf(clubId, u.id)) return showErrors(form, {code:`You're already a member of ${club.name}.`});
  DB.add("memberships", newMembership(clubId));
  save(); render(); toast(`Welcome to ${club.name}!`);
}

function saveHourLog(form){
  const fd = new FormData(form), u = currentUser(), d = Object.fromEntries(fd.entries());
  const hours = Number(d.hours), clubId = asId(d.club);
  const errs = {
    club: !clubById(clubId) || isOpenClub(clubById(clubId)) || !membershipOf(clubId,u.id) ? "Choose a club you belong to." : "",
    date: !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ? "Choose the date you volunteered." : d.date > TODAY ? "You can't log hours for a future date." : d.date < addDays(-365) ? "Hours must be from the past year." : "",
    hours: !(hours >= 0.25 && hours <= 24) ? "Enter between 0.25 and 24 hours." : Math.round(hours * 4) !== hours * 4 ? "Use quarter hours, like 1.5 or 2.25." : "",
    place:V.text(d.place.trim(), "the location", 2, 160),
    activity:V.text(d.activity.trim(), "the activity", 10, 1000, true),
    supervisor:V.text(d.supervisor.trim(), "the supervisor’s name", 2, 80),
    contact: !V.email(d.contact) || (!V.phone(d.contact.trim()) && d.contact.trim().length > 0) ? "" : "Enter your supervisor's email or 10-digit phone, so officers can confirm.",
  };
  if (!showErrors(form, errs)) return;
  const record = {id:DB.newId("hourLogs"), clubId, userId:u.id, name:u.name, date:d.date, hours, place:d.place.trim(), activity:d.activity.trim(),
    supervisor:d.supervisor.trim(), contact:d.contact.trim(), status:"pending", at:new Date().toISOString()};
  return saveFormRecord(form,"hourLogs",{id:record.id,record},"Submitting hours…", () => {
    save(); if (form.isConnected) closeModal(); render();
    toast(`Logged ${fmtH(hours)} hours for ${clubById(clubId).name}. An officer will review them.`);
  });
}

function confirmHourReview(id,status,note,opener){
  const log = state.hourLogs.find(record => record.id === id), u = currentUser();
  if (log?.status !== "pending" || !isClubManager(log.clubId,u) || log.userId === u.id) return;
  const approved = status === "approved", key = `review-hours:${id}`;
  openConfirmation({title:approved ? "Approve these hours?" : "Decline these hours?",subject:`${log.name} · ${fmtH(log.hours)} hours`,
    detail:approved ? "These hours will count as approved service." : "The volunteer will receive your reason.",
    label:approved ? "Approve hours" : "Decline hours",key,opener,compact:!approved},
  trigger => reviewLog(id,status,note,trigger));
}

function reviewLog(id, status, note = "", trigger){
  const l = state.hourLogs.find(x => x.id === id), u = currentUser();
  if (!l || !isClubManager(l.clubId, u)) return toast("Only this club's officers and adviser can review hours.", "bad");
  if (l.userId === u.id) return toast("Someone else needs to approve your own hours.", "bad");
  if (l.status !== "pending") return confirmationError(trigger,"These hours have already been reviewed.");
  const fields = {status,reviewedBy:u.name,reviewedAt:TODAY,note};
  const done = () => {
    if (!DB.live || !Cloud.workspaceURL()) notify(l.userId, status === "approved" ? `${clubById(l.clubId).name} approved your ${fmtH(l.hours)} hours at ${l.place}.` : `${clubById(l.clubId).name} didn't approve your ${fmtH(l.hours)} hours at ${l.place}${note ? `: ${note}` : "."}`, `log-${l.id}-${status}`, l.clubId);
    save(); toast(status === "approved" ? `Approved ${fmtH(l.hours)} hours for ${l.name}.` : `Hours not approved. ${l.name} was told why.`);
  };
  if (DB.live && Cloud.workspaceURL()) return runPending(`review-hours:${id}`,"Saving review…",trigger,
    ()=>Cloud.workspace("reviewHours",{id,status,note}),done,error=>confirmationError(trigger,Cloud.friendly(error)));
  if (DB.live) return saveLiveRecords(`review-hours:${id}`,"Saving review…",trigger,"hourLogs",[{id,fields}],done);
  DB.update("hourLogs",l,fields); done(); render();
}

function confirmHourWithdrawal(id,opener){
  const log = state.hourLogs.find(record => record.id === id);
  if (log?.status !== "pending" || log.userId !== currentUser()?.id) return;
  const key = `withdraw-hours:${id}`;
  openConfirmation({title:"Withdraw these hours?",subject:log.activity,detail:"This removes the entry from the club’s review queue.",
    label:"Withdraw hours",key,opener,compact:true}, trigger => {
    const remove = () => { state.hourLogs = state.hourLogs.filter(record => record.id !== id); save(); render(); toast("Hours withdrawn."); };
    if (DB.live) return runPending(key,"Withdrawing hours…",trigger,() => Cloud.fs.doc(`hourLogs/${id}`).delete(),remove,
      error => confirmationError(trigger,Cloud.friendly(error)));
    const latest = state.hourLogs.find(record => record.id === id);
    if (latest?.status !== "pending") return confirmationError(trigger,"These hours have already been reviewed.");
    remove();
  });
}

function saveClub(form, trigger, draftId){
  const fd = new FormData(form), d = Object.fromEntries(fd.entries()), id = form.dataset.id ? asId(form.dataset.id) : null, old = id ? clubById(id) : null;
  const u = currentUser(), isNew = !id, goalOnly = form.id === "clubGoalForm";
  if (id && !old) return confirmationError(trigger,"This club is unavailable.");
  if (isNew && (!canCreateClub(u) || clubsCreatedBy(u).length >= CLUB_LIMIT)){
    return confirmationError(trigger,"You can have up to four active clubs you created.");
  }
  if (old) d.visibility = old.visibility || "private";
  const open = isOpenClub(d);
  if (open && goalOnly) return;
  const hours = open || !d.reqHours ? 0 : Number(d.reqHours);
  if (goalOnly){
    if (!old || old.archived || !isClubManager(id,u)) return confirmationError(trigger,"You can set goals for active clubs you manage.");
    Object.assign(d,{name:old.name,about:old.about || "",contact:old.contact || "",short:old.short,visibility:old.visibility || "private"});
  } else if (old && !isAdviser(old.id,u)) return toast("Only the adviser can change these club settings.", "bad");
  let short = d.short.trim().toUpperCase();
  if (isNew && !short){
    const words = d.name.toUpperCase().match(/[A-Z0-9]+/g) || [];
    const initials = words.length > 1 ? words.map(word => word[0]).join("") : words[0] || "";
    short = initials.length >= 2 ? initials.slice(0,6) : "CLUB";
  }
  const customGap = Boolean(d.alertGap?.trim());
  const threshold = customGap ? Number(d.alertGap) : HourPace.defaultGap(hours);
  const errs = {
    alertGap:hours && customGap && !(threshold >= 0.25 && threshold <= hours && Number.isInteger(threshold * 4)) ? "Use quarter hours between 0.25 and the term goal." : "",
    emailAlerts:!open && d.emailAlerts && !hours ? "Set a term goal before enabling email alerts." : "",
    name:V.text(d.name.trim(), "the club name", 2, 80),
    about:V.text(d.about.trim(), "the club description", isNew || (d.about.trim() && old.about !== d.about.trim()) ? 20 : 0, 1000, true),
    contact:d.contact || isNew || old.contact ? V.email(d.contact.trim()) : "",
    visibility:["private","public"].includes(d.visibility) ? "" : "Choose a club type.",
    short: !/^[A-Z0-9]{2,6}$/.test(short) ? "Use 2–6 letters or numbers, like HOSA." : "",
    reqHours: !(hours === 0 || (hours >= 0.25 && hours <= 500)) ? "Enter 0 to 500 hours." : "",
    label: hours ? V.text(d.label.trim(), "the term name", 2, 30) : "",
    start: hours && !d.start ? "Choose when the term starts." : "",
    end: hours && (!d.end || d.end <= d.start) ? "The term must end after it starts." : "",
  };
  if (["reqHours","label","start","end","alertGap","emailAlerts"].some(key => errs[key])) form.querySelector("details").open = true;
  if (!showErrors(form, errs)) return false;
  const club = {name:d.name.trim(), short, about:d.about.trim(), visibility:d.visibility,
    ...(d.contact.trim() ? {contact:d.contact.trim().toLowerCase()} : {}), req:hours ? {hours, label:d.label.trim(), start:d.start, end:d.end, ...(customGap ? {alertGap:threshold} : {}), emailAlerts:!!d.emailAlerts} : null};
  if (isNew && !trigger){
    const id = DB.newId("clubs");
    return openConfirmation({title:"Create this club?",subject:club.name,key:"create-club",label:"Create club",
      detail:`${club.visibility === "public" ? "Anyone can sign up through Opportunities. Attendance is tracked without club membership." : "Members join with a club code. Guests can use a link for one event."} This uses one of your four active club slots.`,
      opener:form.querySelector('[type="submit"]')}, button => saveClub(form,button,id));
  }
  if (goalOnly && !trigger) return openConfirmation({title:"Update this hour goal?",subject:old.name,key:"edit-club",
    label:"Save hour goal",detail:club.req ? `Members will work toward ${fmtH(club.req.hours)} hours for ${club.req.label}.` : "This removes the current hour goal.",
    opener:form.querySelector('[type="submit"]')}, button => saveClub(form,button));
  const settings = goalOnly ? {req:club.req} : club;
  if (old && DB.live) return runPending("edit-club", "Saving club…", trigger || form.querySelector('[type="submit"]'),
    () => DB.commit("clubs", [{id:old.id, fields:settings}]),
    () => { if (form.isConnected) closeModal(); render(); toast("Club settings saved."); }, error => confirmationError(trigger,Cloud.friendly(error)));
  if (old){ DB.update("clubs", old, settings); toast(`${club.name} was updated.`); }
  else {
    const clubId = draftId;
    const record = {id:clubId, ...club, createdBy:u.id};
    const adviser = {id:`${clubId}_${u.id}`, clubId, userId:u.id, role:"adviser", name:u.name, email:u.email, joinedAt:TODAY};
    const code = open ? null : makeCode(club.short);
    const done = () => { ui.club = clubId; ui.view = "manage"; toast(open ? `${club.name} was created. Add an event to get started.` : `${club.name} was created. Share the join code with your members.`); };
    if (DB.live) return runPending("create-club", "Creating club…", trigger,
      () => Cloud.createClub(record, adviser, code),
      () => { if (form.isConnected) closeModal(); done(); render(); },
      error => confirmationError(trigger,Cloud.friendly(error)));
    DB.add("clubs", record);
    DB.add("memberships", adviser);
    if (code) setClubCode(record, code);
    done();
  }
  save(); closeModal(); render();
}
function setClubCode(c, code){
  if (isOpenClub(c)) return;
  if (DB.live) return Cloud.setClubCode(c.id, code);
  state.clubCodes[c.id] = code;
}

function confirmClubCode(id,opener){
  const club = clubById(id);
  if (!club || isOpenClub(club) || club.archived || !isAdviser(id)) return;
  const key = `rotate-club-code:${id}`;
  openConfirmation({title:"Replace the club join code?",subject:club.name,detail:"The old code will stop accepting new members.",
    label:"Replace code",key,opener,compact:true}, trigger => runPending(key,"Replacing code…",trigger,
    () => setClubCode(club,makeCode(club.short)),
    () => { save(); render(); toast("New join code created."); }, error => confirmationError(trigger,Cloud.friendly(error))));
}

function confirmMembershipChange(mode,id,opener){
  const membership = state.memberships.find(m => m.id === id);
  const club = membership && clubById(membership.clubId), user = currentUser();
  if (!club || !user || membership.role === "adviser") return;
  const leaving = mode === "leave";
  if (leaving ? membership.userId !== user.id : membership.userId === user.id || !isClubManager(club.id,user)) return;
  openConfirmation({
    title:isOpenClub(club) ? "Remove coordinator access?" : leaving ? "Leave this club?" : "Remove this member?",
    subject:leaving ? club.name : membership.name,
    detail:isOpenClub(club) ? "This ends access to event management and volunteer records." : leaving ? "Club announcements will disappear from your account." : `${membership.name} will lose access to ${club.name}'s club announcements and member-only listings.`,
    label:leaving ? "Leave club" : "Remove member", key:`membership:${id}`,opener,compact:true,
  }, trigger => {
    const done = () => {
      state.memberships = state.memberships.filter(m => m.id !== id);
      if (leaving) clearDiscussionClub(club.id);
      save(); render(); toast(leaving ? `You left ${club.name}.` : `${membership.name} was removed.`);
    };
    if (DB.live) return runPending(`membership:${id}`,"Saving membership…",trigger,
      () => Cloud.fs.collection("memberships").doc(id).delete(),done,error => confirmationError(trigger,Cloud.friendly(error)));
    done();
  });
}

function confirmArchiveClub(id,opener){
  const club = clubById(id), user = currentUser();
  if (!club || !(user?.admin || club.createdBy === user?.id)) return;
  const archived = !club.archived, verb = archived ? "Archive" : "Restore";
  openConfirmation({
    title:`${verb} this club?`,subject:club.name,key:`archive-club:${id}`,label:`${verb} club`,opener,
    detail:archived ? "This hides new sign-ups, invitations, and public listings for the club. Existing records stay available. An active club slot opens up."
      : "This uses one of your four active club slots and reopens the club to members.",
  }, trigger => {
    const done = () => { club.archived = archived; save(); render(); toast(`Club ${archived ? "archived" : "restored"}.`); };
    if (!archived && clubsCreatedBy(user).length >= CLUB_LIMIT && club.createdBy === user.id){
      return confirmationError(trigger,"Archive another club before restoring this one.");
    }
    if (DB.live) return runPending(`archive-club:${id}`,`${verb === "Archive" ? "Archiving" : "Restoring"} club…`,trigger,
      () => Cloud.workspace("archiveClub",{clubId:id,archived}),done,error => confirmationError(trigger,Cloud.friendly(error)));
    done();
  });
}

function openCoordinatorInvite(clubId){
  const club = clubById(clubId);
  if (!club || club.archived || !isAdviser(clubId)) return;
  openModal(`<form id="coordinatorInviteForm" data-club="${clubId}" class="stack" novalidate>
    <div class="spread"><h2>Invite a coordinator</h2><button type="button" class="btn secondary sm" data-act="close">Close</button></div>
    <p>Give someone access to manage ${isOpenClub(club) ? "events and attendance" : "events, members, and announcements"} for ${esc(club.name)}.</p>
    <div class="field"><label for="ci-email">Invitee email <span class="muted">(optional)</span></label>
    <input id="ci-email" name="email" type="email" maxlength="254" aria-describedby="ci-email-help e-email">
    <small id="ci-email-help" class="muted">Enter an email to restrict the invitation to that account.</small><span id="e-email" class="ferr"></span></div>
    <div class="row"><button type="submit" class="btn">Create invitation</button></div></form>`,{dismissOnBackdrop:false});
}

function saveCoordinatorInvite(form){
  const clubId = asId(form.dataset.club), club = clubById(clubId), user = currentUser();
  const address = String(new FormData(form).get("email")).trim().toLowerCase();
  if (!club || club.archived || !isAdviser(clubId)) return;
  if (!showErrors(form,{email:address ? V.email(address) : ""})) return;
  const done = ({code}) => {
    const mail = address ? `<a class="btn secondary" href="mailto:${esc(address)}?subject=${encodeURIComponent("VolunteerHub club invitation")}&amp;body=${encodeURIComponent("In VolunteerHub, open Clubs and enter this coordinator invitation code for " + club.name + ": " + code)}">Open email draft</a>` : "";
    openModal(`<div class="spread"><h2>Coordinator invitation</h2><button type="button" class="btn secondary sm" data-act="close">Close</button></div>
      <p>Ask the recipient to enter this single-use code under Clubs within seven days.</p><div class="field"><label for="coordinator-code">Invitation code</label>
      <input id="coordinator-code" value="${esc(code)}" readonly></div><div class="row">
      <button type="button" class="btn" data-act="copyCode" data-v="${esc(code)}">Copy code</button>${mail}</div>`);
  };
  if (DB.live) return runPending("coordinator-invite","Creating invitation…",form.querySelector('[type="submit"]'),
    () => Cloud.workspace("createCoordinatorInvite",{clubId,address}),done,error => toast(Cloud.friendly(error),"bad"));
  const code = workspaceCode();
  (state.workspaceLinks ||= {})[code] = {clubId,address,createdBy:user.id,expiresAt:Date.now()+7*86400000};
  save(); done({code});
}

function openClubCredit(membershipId){
  const member = state.memberships.find(m => m.id === membershipId), club = member && clubById(member.clubId);
  if (!club || isOpenClub(club) || club.archived || !isClubManager(club.id) || member.userId === currentUser().id) return;
  openModal(`<form id="clubCreditForm" class="stack" novalidate data-member="${esc(member.id)}">
    <div class="spread"><h2>Add hours for ${esc(member.name)}</h2><button type="button" class="btn secondary sm" data-act="close">Close</button></div>
    <p class="muted">Credit completed service for ${esc(club.name)}. Dates in the current term count toward its goal.</p>
    <div class="grid2">
      <div class="field"><label for="credit-date">Service date</label><input id="credit-date" name="date" type="date" required min="${addDays(-365)}" max="${TODAY}" value="${TODAY}" aria-describedby="e-date"><span id="e-date" class="ferr"></span></div>
      <div class="field"><label for="credit-hours">Hours</label><input id="credit-hours" name="hours" type="number" required min="0.25" max="24" step="0.25" aria-describedby="e-hours"><span id="e-hours" class="ferr"></span></div>
    </div>
    <div class="field"><label for="credit-activity">Service performed</label><textarea id="credit-activity" name="activity" rows="3" maxlength="400" required aria-describedby="e-activity"></textarea><span id="e-activity" class="ferr"></span></div>
    <div class="row"><button type="submit" class="btn" aria-haspopup="dialog">Review hours</button></div>
  </form>`,{dismissOnBackdrop:false});
}

function saveClubCredit(form){
  const member = state.memberships.find(m => m.id === form.dataset.member), club = member && clubById(member.clubId);
  const actor = currentUser();
  if (!club || isOpenClub(club) || club.archived || !isClubManager(club.id,actor) || member.userId === actor.id) return;
  const {date,hours,activity} = Object.fromEntries(new FormData(form)), amount = Number(hours), description = activity.trim();
  if (!showErrors(form,{
    date:!Number.isFinite(HourPace.day(date)) || date > TODAY || date < addDays(-365) ? "Choose a service date within the past year." : "",
    hours:amount < .25 || amount > 24 || !Number.isInteger(amount*4) ? "Enter 0.25 to 24 hours in quarter-hour increments." : "",
    activity:V.text(description,"the service description",10,400,true),
  })) return;
  const id = DB.newId("hourLogs"), key = "club-credit:" + id;
  const input = {id,clubId:club.id,userId:member.userId,date,hours:amount,activity:description};
  openConfirmation({title:"Add these hours?",subject:`${member.name} · ${fmtH(amount)} hours`,key,
    detail:`Adds an approved entry to ${club.name}'s service record for ${fmtDate(date)}.`,label:"Add hours",
    opener:form.querySelector('[type="submit"]')}, trigger => {
    const done = () => { if (form.isConnected) closeModal(); render(); toast(`Added ${fmtH(amount)} hours for ${member.name}.`); };
    if (DB.live){
      return runPending(key,"Adding hours…",trigger,() => Cloud.workspace("creditClubHours",input),done,
        error => confirmationError(trigger,Cloud.friendly(error)));
    }
    if (!membershipOf(club.id,member.userId) || !isClubManager(club.id) || club.archived){
      return confirmationError(trigger,"This club or member is unavailable.");
    }
    DB.add("hourLogs",{...input,name:member.name,place:club.name,supervisor:actor.name,contact:club.contact || "",
      status:"approved",at:new Date().toISOString(),source:"coordinator",creditedBy:actor.id,reviewedBy:actor.name,reviewedAt:TODAY});
    notify(member.userId,`${club.name} added ${fmtH(amount)} approved hours.`,key,club.id);
    save(); done();
  });
}

function claimCoordinatorInvite(form){
  const user = currentUser();
  if (!user || user.guest || Cloud.previewProfile) return;
  const code = String(new FormData(form).get("code")).trim().toLowerCase();
  if (!showErrors(form,{code:/^[a-f0-9]{48}$/.test(code) ? "" : "Enter the complete coordinator invitation code."},"coordinator-error-")) return;
  const done = ({id,name}) => {
    ui.club = id; handlers.nav("manage");
    toast(`You can now manage ${name}.`);
  };
  const failure = error => {
    const current = document.getElementById("claimCoordinatorForm");
    if (current) showErrors(current,{code:Cloud.friendly(error)},"coordinator-error-");
  };
  if (DB.live) return runPending("accept-coordinator","Accepting invitation…",form.querySelector('[type="submit"]'),
    () => Cloud.workspace("acceptCoordinator",{code}),done,failure);
  const invite = state.workspaceLinks?.[code], club = invite && clubById(invite.clubId);
  const creator = invite && state.users.find(account => account.id === invite.createdBy);
  if (!club || club.archived || (!creator || !isAdviser(club.id,creator)) || invite.expiresAt <= Date.now() ||
      (invite.usedBy && (invite.usedBy !== user.id || !isClubManager(club.id,user))) || (invite.address && invite.address !== user.email)){
    return failure({workspaceMessage:"This invitation is unavailable for this account."});
  }
  const existing = membershipOf(club.id,user.id);
  if (existing?.role === "member") existing.role = "officer";
  if (!existing) DB.add("memberships",{id:club.id+"_"+user.id,clubId:club.id,userId:user.id,role:"officer",name:user.name,email:user.email,joinedAt:TODAY});
  invite.usedBy = user.id; save(); done(club);
}
