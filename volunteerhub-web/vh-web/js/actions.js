/*
 * actions.js
 * What happens when someone does something: logging in, signing up for a shift, joining
 * or leaving a waitlist, saving an event, posting an announcement, reporting a concern,
 * and the `handlers` table that maps each button's data-act name to a function.
 * Every change to saved data goes through DB (db.js), so it works in demo and live mode.
 */
"use strict";

/* ----- Accounts ----- */

function doLogin(form){
  const fd = new FormData(form), email = String(fd.get("email")).trim().toLowerCase(), pw = String(fd.get("password"));
  const err = $("#li-err");
  if (!email || !pw){ err.textContent = "Enter your email and password."; return; }
  if (V.email(email) || pw.length > 4096){ err.textContent = "Enter a valid email and password."; return; }
  if (!OFFLINE_WORKBOOK || Cloud.enabled){
    err.textContent = "";
    return runPending("auth", "Signing in…", form.querySelector('[type="submit"]'), () => Cloud.login(email, pw),
      null, error => authFormError(form.id, null, error));
  }
  const u = state.users.find(x => x.email === email);
  if (!u || !checkPassword(pw, u)){ err.textContent = "That email and password don't match."; return; }
  state.session.userId = u.id; ui.view = "dashboard"; save(); render(); maybeStartTour();
}

function doSignup(form){
  const d = Object.fromEntries(new FormData(form));
  const completing = form.id === "completeProfileForm";
  const email = completing ? Cloud.auth.currentUser.email : d.email.trim().toLowerCase();
  const hosted = !OFFLINE_WORKBOOK || Cloud.enabled;
  const errors = {name:V.name(d.name), email:V.email(email), phone:V.phone(d.phone), zip:d.zip.trim() ? zipError(d.zip) : ""};
  if (!completing){
    errors.password = V.password(d.password);
    errors.confirm = d.password === d.confirm ? "" : "Passwords don't match.";
  }
  if (errors.phone || errors.zip) form.querySelector(".auth-options").open = true;
  if (!hosted && state.users.some(u => u.email === email)) errors.email = "An account with this email already exists. Try signing in.";
  if (!showErrors(form, errors)) return;
  const profile = {name:d.name.trim(), email, phone:d.phone.trim(), skills:[], availability:[], zip:d.zip.trim(), emergency:"",
    verified:false, reads:[], toured:false};
  if (hosted){
    return runPending("auth", completing ? "Saving your profile…" : "Creating your account…", form.querySelector('[type="submit"]'),
      () => completing ? Cloud.saveNewProfile(Cloud.auth.currentUser, profile) : Cloud.signup(profile, d.password),
      null, error => authFormError(completing || Cloud.needsProfile ? "completeProfileForm" : form.id, null, error));
  }
  const hash = hashPassword(d.password);
  const u = DB.add("users", {id:DB.newId("users"), ...profile, passSalt:hash.salt, passHash:hash.hash});
  state.session.userId = u.id; ui.view = "dashboard"; save(); render(); maybeStartTour();
}

function doReset(form){
  const email = String(new FormData(form).get("email")).trim();
  if (V.email(email)) return showErrors(form, {email:V.email(email)});
  return runPending("auth", "Sending reset link…", form.querySelector('[type="submit"]'), () => Cloud.resetPassword(email),
    () => { if (ui.authMode === "reset") navigatePublic("login"); toast("Check your email for a link to reset your password."); },
    error => authFormError(form.id, "email", error));
}

function saveProfile(form){
  const fd = new FormData(form), u = currentUser(), zip = fd.get("zip").trim(), emergency = fd.get("emergency").trim();
  const errs = {name:V.name(fd.get("name")), phone:V.phone(fd.get("phone")), zip:zip ? zipError(zip) : "",
    emergency:V.text(emergency, "the emergency contact", 0, 100)};
  if (!showErrors(form, errs)) return;
  const fields = {name:fd.get("name").trim(), phone:fd.get("phone").trim(), skills:fd.getAll("skills"), availability:fd.getAll("availability"), zip, location:null, emergency};
  return saveFormRecord(form,"users",{id:u.id,fields},"Saving profile…", () => {
    ui.find.location = null;
    save(); render(); toast("Profile saved.");
  });
}

function findOpportunities(form){
  const fd = new FormData(form), q = fd.get("q").trim(), zip = fd.get("zip").trim();
  const errors = {q:V.text(q,"the search",0,120), zip:zip ? zipError(zip) : ""};
  if (errors.zip) form.querySelector("details").open = true;
  if (!showErrors(form,errors)) return;
  Object.assign(ui.find,{q,location:zip,cat:fd.get("cat"),radius:fd.get("radius")});
  render();
  const results = document.getElementById("search-results"); if (results) results.focus();
}

/* ----- Volunteer sign-ups ----- */

function confirmShiftSignup(eid, waitlist, opener){
  const event = eventById(eid);
  if (eventHasEnded(event)) return toast("This event has already ended.", "bad");
  const fields = ["title","date","start","end","location","minAge"];
  const shown = fields.map(field => event[field]);
  openConfirmation({
    title:waitlist ? "Join the waitlist?" : "Sign up for this shift?",
    event, key:`shift:${eid}`, opener, content:`${shiftAgeRequirements(event)}${signupComments("signup-comments")}`,
    detail:waitlist ? "You’ll be signed up automatically if a spot opens and the shift fits your schedule." : "This adds the shift to My schedule.",
    label:waitlist ? "Join waitlist" : "Confirm sign-up",
  }, trigger => {
    const latest = eventById(eid);
    if (latest && fields.some((field, i) => latest[field] !== shown[i])) return confirmationError(trigger, "This shift’s details changed. Cancel to review them.");
    const comments = $("#signup-comments").value.trim();
    if (V.text(comments,"comments",0,500,true)) return confirmationError(trigger,"Use 500 characters or fewer for comments.");
    return waitlist ? joinWaitlist(eid, trigger, comments) : signup(eid, trigger, comments);
  });
}

// Sign the current volunteer up for an event, after checking it's allowed.
function signup(eid, trigger, comments = ""){
  const u = currentUser(), e = eventById(eid);
  if (eventHasEnded(e)) return confirmationError(trigger, "This event has already ended.");
  if (!u || !canSeeEvent(e,u)) return confirmationError(trigger, "This shift is no longer available to you.");
  if (DB.live && (!isVerified(e) || Sync.outstanding(requiredFeeds("shifts")).length)) return confirmationError(trigger, "Wait for the organizer and shift availability to be confirmed.");
  if (DB.live) return saveWorkspaceRegistration(e,trigger,comments);
  if (spotsLeft(e) <= 0) return confirmationError(trigger, "This shift filled up. Cancel to review available shifts.");
  const existing = myReg(u.id, eid) || (DB.live && state.regs.find(r => r.id === DB.registrationId(eid, u.id)));
  if (existing && !["waitlist","cancelled"].includes(existing.status)) return confirmationError(trigger, "You're already signed up for this event.");
  const clash = findClash(u.id, e);
  if (clash) return confirmationError(trigger, `This overlaps with ${clash.title} (${timeRange(clash)}) that day.`);
  const success = () => {
    const registration = myReg(u.id, eid);
    if (registration?.status === "waitlist") toast(`You joined the waitlist for ${e.title}.`);
    else toast(`You're signed up for ${e.title} on ${fmtDate(e.date)}.`);
  };
  const record = {id:DB.registrationId(eid, u.id), userId:u.id, eventId:eid, status:"registered", hours:0,comments};
  if (DB.live) return saveLiveRecords(`shift:${eid}`, "Saving your sign-up…", trigger, "regs",
    [existing ? {id:existing.id, fields:{status:"registered",comments}} : {id:record.id, record}], success);
  if (existing) DB.update("regs", existing, {status:"registered",comments});
  else DB.add("regs", record);
  save(); render(); success();
}

// Add the current volunteer to the end of a full event's waitlist.
function joinWaitlist(eid, trigger, comments = ""){
  const u = currentUser(), e = eventById(eid);
  if (eventHasEnded(e)) return confirmationError(trigger, "This event has already ended.");
  if (!u || !canSeeEvent(e,u)) return confirmationError(trigger, "This shift is no longer available to you.");
  if (DB.live) return saveWorkspaceRegistration(e,trigger,comments);
  if (myReg(u.id, eid)) return confirmationError(trigger, "You're already on the list for this event.");
  if (spotsLeft(e) > 0) return signup(eid, trigger, comments);                       // a spot is open, so just sign up
  const clash = findClash(u.id, e);
  if (clash) return confirmationError(trigger, `This overlaps with ${clash.title} (${timeRange(clash)}) that day.`);
  const r = {id:DB.registrationId(eid, u.id), userId:u.id, eventId:eid, status:"waitlist", hours:0,comments};
  DB.add("regs", r);
  save(); render(); toast(`You're #${waitlistPosition(r)} on the waitlist for ${e.title}.`);
}

function signupComments(id){
  return `<div class="field"><label for="${id}">Comments <span class="muted">(optional)</span></label>
    <textarea id="${id}" name="comments" rows="2" maxlength="500" aria-describedby="${id}-help e-comments"></textarea><span class="ferr" id="e-comments"></span>
    <small id="${id}-help" class="muted">Shared with the event organizer.</small></div>`;
}
function saveWorkspaceRegistration(event,trigger,comments){
  return runPending(`shift:${event.id}`,"Saving your sign-up…",trigger,
    () => Cloud.workspace("register",{eventId:event.id,comments}),
    result => toast(result.status === "waitlist" ? `You're on the waitlist for ${event.title}.` : `You're signed up for ${event.title}.`),
    error => confirmationError(trigger,Cloud.friendly(error)));
}

function confirmShiftCancellation(id, opener){
  const reg = state.regs.find(r => r.id === id), event = reg && eventById(reg.eventId);
  if (reg?.userId !== currentUser()?.id || eventHasEnded(event) || !["registered","waitlist"].includes(reg.status)) return;
  const wasWaiting = reg.status === "waitlist", confirmedStatus = reg.status;
  openConfirmation({
    title:wasWaiting ? "Leave this waitlist?" : "Cancel your sign-up?",
    event, key:`shift:${event.id}`, compact:true, opener,
    detail:wasWaiting ? "You’ll lose your place in line." : "Your spot will open up for another volunteer.",
    dismiss:wasWaiting ? "Cancel" : "Keep my spot",
    label:wasWaiting ? "Leave waitlist" : "Cancel sign-up",
  }, trigger => {
    const latest = state.regs.find(r => r.id === id), shift = eventById(event.id);
    if (latest?.userId !== currentUser()?.id || latest?.status !== confirmedStatus || eventHasEnded(shift)){
      return confirmationError(trigger, "Your shift status changed. Cancel to review it.");
    }
    const done = () => {
      const moved = wasWaiting ? [] : fillFromWaitlist(shift);
      if (ui.modalEvent === shift.id) closeModal();
      toast(wasWaiting ? `You left the waitlist for ${shift.title}.`
        : moved.length ? "Your shift was cancelled. The next person on the waitlist got your spot." : "Your shift was cancelled.");
    };
    const fields = {status:"cancelled"};
    if (DB.live) return runPending(`shift:${shift.id}`, "Cancelling shift…", trigger,
      () => Cloud.workspace("cancel",{eventId:shift.id}), done, error => confirmationError(trigger,Cloud.friendly(error)));
    if (DB.live) return saveLiveRecords(`shift:${shift.id}`, wasWaiting ? "Leaving waitlist…" : "Cancelling shift…", trigger,
      "regs", [{id, fields}], done);
    DB.update("regs", latest, fields);
    done(); save(); render();
  });
}

// Confirm the primary save before showing success. Errors leave the original control
// and any form inputs available so the user can correct the problem or try again.
function saveLiveRecords(key, label, trigger, coll, changes, success, failure){
  return runPending(key, label, trigger, () => DB.commit(coll, changes),
    () => { success(); render(); },
    failure || (error => confirmationError(trigger, `Couldn't complete that change. ${Cloud.friendly(error)}`)));
}

/* ----- Events ----- */

function canManageEvent(e){
  const user = currentUser();
  return !!user && (e.clubId ? isClubManager(e.clubId,user) : DB.isVerifiedCoordinator(user) && (!DB.live || !e.id || user.admin || e.postedBy===user.id));
}

function canEditEvent(event){
  return !!event && !eventHasEnded(event) && !clubById(event.clubId)?.archived && canManageEvent(event);
}

function saveEventForm(form, confirmButton){
  const fd = new FormData(form), id = form.dataset.id ? asId(form.dataset.id) : null, old = id ? eventById(id) : null;
  if (id && !canEditEvent(old)) return confirmationError(confirmButton, "This event can no longer be edited.");
  const d = {title:fd.get("title").trim(), category:fd.get("category"), location:fd.get("location").trim(), zip:fd.get("zip").trim(), date:fd.get("date"), start:fd.get("start"), end:fd.get("end"), slots:fd.get("slots"), skills:fd.getAll("skills"), desc:fd.get("desc").trim(),
             bring:fd.get("bring").trim(), wear:fd.get("wear").trim(), minAge:fd.get("minAge").trim()};
  const repeat = Number(fd.get("repeat") || 0), clubId = old ? old.clubId ?? null : fd.get("club") ? asId(fd.get("club")) : null;
  const n = Number(d.slots), signed = old ? (old.registeredCount ?? activeRegs(old.id).length) : 0, age = d.minAge === "" ? null : Number(d.minAge);
  // A custom address can supply its own ZIP. Saved venues already have a known position.
  const known = venueOf({location:d.location}).east !== undefined;
  const addressZip = d.location.match(/\b[0-9]{5}(?=(?:-[0-9]{4})?(?:[ ,]+USA)?$)/i)?.[0];
  if (!d.zip && !known && lookupZip(addressZip)) d.zip = addressZip;
  if (known && d.zip === eventZipInfo({location:d.location}).zip) d.zip = "";
  const errs = {
    title: V.text(d.title, "the event name", 3, 80),
    location: V.text(d.location, "the location", 1, 160),
    desc: !d.desc && old?.desc !== "" ? "Enter a description of what volunteers will do." : V.text(d.desc, "the description", 0, 2000, true),
    bring: V.text(d.bring, "what to bring", 0, 120),
    wear: V.text(d.wear, "what to wear", 0, 120),
    zip: d.zip ? zipError(d.zip) : "",
    minAge: age !== null && (!Number.isInteger(age) || age < 0 || age > 21) ? "Enter a whole number from 0 to 21, or leave it blank." : "",
    date: !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ? "Choose a date." : (d.date < TODAY && (!old || old.date !== d.date)) ? "The date can't be in the past." : "",
    start: !/^\d{2}:\d{2}$/.test(d.start) ? "Choose a start time." : "",
    end: !/^\d{2}:\d{2}$/.test(d.end) ? "Choose an end time." : (d.start && d.end <= d.start) ? "End time must be after the start time." :
      d.date === TODAY && eventHasEnded(d) ? "Choose an end time in the future." : "",
    slots: !Number.isInteger(n) || n < 1 ? "Enter a whole number of at least 1." : n > 200 ? "The maximum is 200 volunteers." : n < signed ? `${signed} people are already signed up, so you need at least ${signed} spots.` : "",
    repeat: !Number.isInteger(repeat) || repeat < 0 || repeat > 12 ? "Choose from 0 to 12 weeks." : "",
  };
  if (["bring","wear","zip","minAge","repeat"].some(key => errs[key])) form.querySelector("details").open = true;
  if (!showErrors(form, errs)){
    $("#ef-err").textContent = "Fix the highlighted fields to continue.";
    if (confirmButton) return confirmationError(confirmButton, "Cancel to review the highlighted fields.");
    return;
  }
  if (clubId && !isClubManager(clubId)) return confirmationError(confirmButton, "You can only post events for clubs you manage.");
  const user = currentUser();
  if ((!clubId && !canManageEvent({clubId:null})) || (old && !canManageEvent(old))) return confirmationError(confirmButton, "You no longer have permission to save this event.");
  const ev = {...d, slots:n, minAge:age, clubId, updatedAt:TODAY};
  const changed = old && [old.date !== ev.date && "date", (old.start !== ev.start || old.end !== ev.end) && "time",
    (old.location !== ev.location || (old.zip || "") !== ev.zip) && "location"].filter(Boolean);
  const key = `event:${id || "new"}`;
  const opener = form.querySelector('[type="submit"]');
  if (!confirmButton && (!old || changed.length || ev.clubId !== (old.clubId || null) || ev.slots !== old.slots)){
    const audience = clubId && clubById(clubId)?.visibility !== "public" ? `${clubById(clubId).short} members and invited guests` : "all volunteers";
    const capacity = `Open to ${audience}, with a maximum of ${n} ${n === 1 ? "volunteer" : "volunteers"}.`;
    const effect = old ? (changed.length ? "Volunteers signed up or on the waitlist will receive an update." : capacity)
      : repeat ? `Creates ${repeat + 1} weekly events starting on this date. ${capacity}` : capacity;
    return openConfirmation({title:old ? "Save event changes?" : "Create this event?", event:ev, detail:effect,
      label:old ? "Confirm changes" : "Confirm create event", key, opener}, trigger => saveEventForm(form,trigger));
  }
  const finishUpdate = () => {
    const event = eventById(id);
    if (changed.length && !(DB.live)){
      [...activeRegs(id), ...waitlistFor(id)].filter(r => r.status !== "attended" && r.status !== "no-show")
        .forEach(r => notify(r.userId, `${event.title} changed ${changed.join(" and ")}: now ${fmtDate(event.date)}, ${timeRange(event)}, at ${event.location}.`, null, event.clubId));
    }
    const moved = fillFromWaitlist(event);
    return DB.live ? "Event updated."
      : `Event updated.${changed.length ? " Volunteers were told about the change." : ""}${moved.length ? ` ${moved.length} moved off the waitlist.` : ""}`;
  };
  const newMessage = repeat ? `${ev.title} was created for ${repeat + 1} weeks in a row.` : `${ev.title} was created.`;
  const seriesId = DB.live && !old ? (form.seriesId ||= DB.newId("events")) : null;
  const makeEvent = k => ({id:(seriesId || DB.newId("events")) + k, ...ev,
    date:k ? iso(new Date(parseDate(ev.date).getTime() + k * 7 * 86400000)) : ev.date, postedBy:user.id, postedAt:TODAY});
  if (DB.live){
    const changes = old ? [{id, fields:ev}] : Array.from({length:repeat + 1}, (_, k) => {
      const record = makeEvent(k);
      return {id:record.id, record};
    });
    return saveLiveRecords(key, old ? "Saving event changes…" : "Creating event…", confirmButton || opener,
      "events", changes, () => {
        if (form.isConnected) closeModal();
        toast(old ? finishUpdate() : newMessage);
      }, err => {
        const message = `Couldn't save the event. ${Cloud.friendly(err)}`;
        if (confirmButton) confirmationError(confirmButton,message);
        else if (form.isConnected) form.querySelector("#ef-err").textContent = message;
        else toast(message, "bad");
      });
  }
  if (old) DB.update("events", old, ev);
  else for (let k = 0; k <= repeat; k++) DB.add("events", makeEvent(k));
  const message = old ? finishUpdate() : newMessage;
  save(); closeModal(); render(); toast(message);
}

function confirmEventDeletion(id, opener){
  const event = eventById(id);
  if (!canEditEvent(event)) return;
  const upcoming = event.date >= TODAY;
  openConfirmation({
    title:"Delete this event?", event, key:`event:${id}`, compact:true, opener,
    detail:upcoming ? "This removes the event and its sign-ups. Volunteers signed up or waiting for a spot will receive an update."
      : "This removes the event and its attendance records.",
    label:"Delete event",
  }, trigger => {
    const latest = eventById(id);
    if (!canEditEvent(latest)) return confirmationError(trigger, "This event is no longer available to delete.");
    if (DB.live) return runPending(`event:${id}`,"Deleting event…",trigger,
      () => Cloud.workspace("deleteEvent",{eventId:id,confirm:true}),
      () => { closeModal(); toast(`${latest.title} was deleted.`); },
      error => confirmationError(trigger,Cloud.friendly(error)));
    if (latest.date >= TODAY) activeRegs(id).concat(waitlistFor(id)).forEach(r => notify(r.userId, `${latest.title} on ${fmtDate(latest.date)} was cancelled by the organizer.`, null, latest.clubId));
    state.regs.filter(r => r.eventId === id).forEach(r => DB.remove("regs",r.id));
    state.announcements.filter(a => a.audience === String(id)).forEach(a => DB.remove("announcements",a.id));
    DB.remove("events",id);
    if (ui.modalEvent === id) closeModal();
    save(); render(); toast(`${latest.title} was deleted.`);
  });
}

function saveAttendanceHours(input){
  const record = state.regs.find(r => r.id === asId(input.dataset.hours));
  const event = eventById(record?.eventId);
  const user = currentUser();
  if (!record || !user || !event || !canManageEvent(event) || record.userId === user.id ||
      record.status !== "attended" || event.date > TODAY || clubById(event.clubId)?.archived) return render();
  const hours = Number(input.value);
  if (!(hours >= 0.25 && hours <= 12)){
    input.value = record.hours;
    toast("Hours must be between 0.25 and 12.","bad");
    return;
  }
  const fields = {hours:Math.round(hours * 4) / 4};
  if (record.hours === fields.hours){
    input.value = record.hours;
    return;
  }
  const message = () => toast(`Hours updated for ${rosterPerson(record).name}.`);
  if (DB.live) return runPending(`attendance:${event.id}`,"Saving attendance hours…",input,
    () => DB.commit("regs",[{id:record.id,fields}]),
    () => { render(); message(); },
    error => { render(); toast("Couldn’t save attendance hours. " + Cloud.friendly(error),"bad"); });
  DB.update("regs",record,fields);
  save(); render(); message();
}

function confirmWalkIn(form){
  const uid = asId(new FormData(form).get("user")), event = eventById(ui.ciEvent);
  if (!uid) return toast("Choose a volunteer first.", "bad");
  if (!event || !canManageEvent(event) || event.date > TODAY) return toast("Check-in is unavailable for this event.", "bad");
  if (spotsLeft(event) <= 0) return toast("This event is full. Raise the number of volunteers needed in Events first.", "bad");
  const name = userById(uid).name, hours = duration(event), key = `attendance:${event.id}`;
  openConfirmation({
    title:"Add this walk-in?", event, key, opener:form.querySelector('[type="submit"]'),
    detail:`${name} will be marked present and credited with ${fmtH(hours)} service hours.`,
    label:"Confirm walk-in",
  }, trigger => {
    const latest = eventById(event.id);
    if (!latest || !canManageEvent(latest) || latest.date > TODAY) return confirmationError(trigger, "Check-in is unavailable for this event.");
    if (spotsLeft(latest) <= 0) return confirmationError(trigger, "This event is full. Raise the maximum in Events first.");
    if (latest.clubId){
      const canAdd = isOpenClub(clubById(latest.clubId)) ? DB.isVerifiedCoordinator() : membershipOf(latest.clubId,uid);
      if (!canAdd) return confirmationError(trigger,"Use the event signup link for this volunteer.");
    }
    if (duration(latest) !== hours) return confirmationError(trigger, "This event’s duration changed. Cancel to review the roster.");
    const existing = state.regs.find(r => r.userId === uid && r.eventId === latest.id);
    if (existing && HOLDS_SPOT.includes(existing.status)) return confirmationError(trigger, "This volunteer is already on the roster.");
    const fields = {status:"attended", hours};
    const record = {id:DB.registrationId(latest.id,uid), userId:uid, eventId:latest.id, ...fields};
    const done = () => toast(`${name} was added and marked present.`);
    if (DB.live) return runPending(key,"Adding walk-in…",trigger,
      ()=>Cloud.workspace("walkIn",{eventId:latest.id,userId:uid,hours}),done,
      error=>confirmationError(trigger,Cloud.friendly(error)));
    if (existing) DB.update("regs",existing,fields);
    else DB.add("regs",record);
    save(); render(); done();
  });
}

function postAnnouncement(form, trigger, draftId = DB.newId("announcements")){
  const fd = new FormData(form), title = fd.get("title").trim(), body = fd.get("body").trim();
  const errs = {
    title:V.text(title, "the headline", 3, 100),
    body:V.text(body, "the message", 10, 3000, true),
  };
  if (!showErrors(form, errs)) return;
  const audience = fd.get("audience"), event = eventById(asId(audience));
  if (audience !== "all" && (!event || !canManageEvent(event))) return confirmationError(trigger,"Choose an event you manage.");
  const recipientIds = event ? [...new Set([...activeRegs(event.id), ...waitlistFor(event.id)].map(r => r.userId))] : [];
  if (recipientIds.length > 500) return toast("This group exceeds the 500-person limit for a targeted announcement.", "bad");
  if (!DB.isVerifiedCoordinator()) return confirmationError(trigger,"You no longer have permission to publish this update.");
  if (!trigger) return openConfirmation({title:"Post this organization update?",subject:title,key:"post-announcement",
    detail:event ? `Shares this update with the people signed up or waitlisted for ${event.title}.` : "Shares this update with everyone in the workspace.",
    content:`<p class="confirmation-message">${esc(body)}</p>`,label:"Post update",opener:form.querySelector('[type="submit"]')},
    button => postAnnouncement(form,button,draftId));
  const record = {id:draftId,title,body,audience,recipientIds,authorId:currentUser().id,at:new Date().toISOString()};
  const done = () => {
    save(); if (form.isConnected) closeModal(); render();
    const count = reach(record);
    toast(`Posted. It reaches ${count} ${count === 1 ? "volunteer" : "volunteers"}.`);
  };
  if (DB.live) return runPending("post-announcement","Posting announcement…",trigger,
    ()=>Cloud.workspace("postAnnouncement",{id:draftId,title,body,audience}),done,error=>confirmationError(trigger,Cloud.friendly(error)));
  DB.add("announcements",record);
  done();
}

// A volunteer flags a listing that looks wrong, unsafe, or like a scam.
function submitConcern(form){
  const fd = new FormData(form), e = eventById(asId(form.dataset.id)), u = currentUser();
  const reason = fd.get("reason"), details = fd.get("details").trim();
  const errs = {
    reason: !reason ? "Choose what's wrong." : "",
    details: V.text(details, "the details", reason === "Something else" ? 5 : 0, 500, true),
  };
  if (!showErrors(form, errs)) return;
  if (state.concerns.some(c => c.eventId === e.id && c.userId === u.id && c.status === "open")){
    closeModal(); return toast("You already reported this listing. A coordinator is reviewing it.");
  }
  const record = {id:DB.newId("concerns"), eventId:e.id, userId:u.id, reason, details, at:new Date().toISOString(), status:"open"};
  return saveFormRecord(form,"concerns",{id:record.id,record},"Sending report…", () => {
    save(); if (form.isConnected) closeModal(); render(); toast("Thanks for reporting. A site admin will review this listing.");
  });
}

// Save the organization's name, home ZIP, and description from Settings.
function saveOrgSettings(form){
  const fd = new FormData(form), name = fd.get("name").trim(), zip = fd.get("zip").trim(), about = fd.get("about").trim();
  const contact = fd.get("contact").trim();
  const errs = {
    contact:contact ? V.email(contact) : "",
    name:V.text(name, "the organization name", 2, 60),
    zip: zipError(zip),
    about:V.text(about, "the description", 0, 160, true),
  };
  if (!showErrors(form, errs)) return;
  const org = {name, zip, about, ...(contact ? {contact} : {})};
  const done = () => { save(); render(); toast(`Saved. ${name} in ${placeName(lookupZip(zip))}.`); };
  if (DB.live) return runPending(form.id, "Saving settings…", form.querySelector('[type="submit"]'),
    () => Cloud.setOrg(org), done, err => toast(Cloud.friendly(err), "bad"));
  DB.setOrg(org); done();
}

// Live mode: give a brand-new organization a few sample events to start from.
function addSampleEvents(){
  const me = currentUser().id, sample = seed().events.filter(e => e.date > TODAY && e.postedBy === 1).slice(0, 6);
  if (DB.live){
    const first=DB.newId("events");
    const events=sample.map(({postedBy,postedAt,updatedAt,...e},i)=>({...e,id:first+i,clubId:null}));
    return openConfirmation({title:"Publish six sample shifts?",detail:"These examples will be visible to volunteers in Opportunities.",
      label:"Publish shifts",key:"create-samples",opener:document.activeElement},button=>
      runPending("create-samples","Publishing sample shifts…",button,()=>Cloud.workspace("createSamples",{events}),
        ()=>toast("Sample shifts published."),err=>confirmationError(button,Cloud.friendly(err))));
  }
  sample.forEach((e, k) => DB.add("events", {...e, id:DB.newId("events") + k, clubId:null, postedBy:me, postedAt:TODAY, updatedAt:TODAY}));
  save(); render(); toast(`Added ${sample.length} sample events. Edit or delete them anytime.`);
}

/* ----- Two-step confirm actions (the button says "Confirm ..." after the first click) ----- */

function confirmAction(kind, id, trigger){
  if (kind === "resetdemo") return handlers.resetDemo();
  if (kind === "ann" && DB.live) return runPending("delete-announcement","Removing announcement…",trigger,()=>Cloud.workspace("deleteAnnouncement",{id,confirm:true}),()=>toast("Announcement deleted."),err=>toast(Cloud.friendly(err),"bad"));
  if (kind === "ann"){ DB.remove("announcements", id); toast("Announcement deleted."); }
  if (kind === "verify" || kind === "unverify"){
    const u = userById(id);
    const fields = kind === "verify" ? {verified:true, verifiedAt:TODAY} : {verified:false, verifiedAt:""};
    const done = () => toast(fields.verified ? `${u.name} is now a verified organizer.` : `${u.name} is no longer verified.`);
    if (DB.live) return Cloud.setOrganizerVerification(u, fields).then(done).catch(error => toast(Cloud.friendly(error), "bad"));
    DB.update("users", u, fields);
    done();
  }
  if (kind === "delacct") return deleteMyAccount();
}

// Privacy: a person can delete their own account. Upcoming sign-ups are cancelled first
// so their spots open up for others.
function deleteMyAccount(){
  if (DB.live && currentUser()?.guest){
    const me = currentUser(), shifts = state.regs.filter(r => r.userId === me.id && ["registered","waitlist"].includes(r.status) && eventById(r.eventId)?.date >= TODAY);
    return runPending("delete-account", "Deleting guest profile…", null, () => Cloud.deleteAccount(null, shifts), null, err => toast(Cloud.friendly(err), "bad"));
  }
  if (DB.live) return openModal(`<form id="deleteAccountForm" class="stack" novalidate>
    <h2>Confirm account deletion</h2>
    <p class="muted">Enter your password to delete your sign-in and profile. Service and attendance records may be retained by your organization.</p>
    <div class="field"><label for="delete-account-password">Password</label><input id="delete-account-password" name="password" type="password" autocomplete="current-password" maxlength="4096"></div>
    <p class="formerr" role="alert"></p>
    <div class="row"><button class="btn danger" type="submit">Delete my account</button><button class="btn secondary" type="button" data-act="close">Cancel</button></div></form>`);
  const u = currentUser();
  state.regs.filter(r => r.userId === u.id && (r.status === "registered" || r.status === "waitlist") && eventById(r.eventId).date >= TODAY)
    .forEach(r => DB.update("regs", r, {status:"cancelled"}));

  DB.remove("users", u.id);
  state.session.userId = null; ui.view = "dashboard"; save(); render(); toast("Your account was deleted.");
}

function confirmAccountDeletion(form){
  const password = new FormData(form).get("password"), error = form.querySelector(".formerr");
  if (!password || password.length > 4096){ error.textContent = "Enter your password."; return; }
  const user = currentUser();
  const shifts = state.regs.filter(r => r.userId === user.id && ["registered","waitlist"].includes(r.status) && eventById(r.eventId)?.date >= TODAY);
  return runPending("delete-account", "Deleting account…", form.querySelector('[type="submit"]'),
    () => Cloud.deleteAccount(password, shifts), null, err => { error.textContent = Cloud.friendly(err); });
}

/* ----- Pop-ups ----- */

// The right event pop-up for the person's role.
const eventPopup = (e, u) => canManageEvent(e) && ["events","manage"].includes(ui.view) ? eventDetail(e) : volunteerEventPopup(e, u);
function showEventPopup(id){
  openModal(eventPopup(eventById(id), currentUser()));
  ui.modalEvent = id;      // lets render() refresh this pop-up after a sign-up
}
function copyText(text, what){
  try { navigator.clipboard.writeText(text).then(() => toast(`Copied ${what}.`), () => copyCSV(text)); }
  catch(e){ copyCSV(text); }
}

// Opens the shared workspace with a single sample account.
function startDemo({resume = false, replace = resume} = {}){
  const view = resume && ui.requestedRoute ? ui.requestedRoute : "dashboard";
  closeModal(false);
  Object.assign(ui.find, {q:"", location:null}); ui.disclosures.clear(); ui.armed = null; ui.tour = null;
  Cloud.enterDemo();
  ui.view = view; ui.requestedRoute = null;
  ui.menu = false;
  setPageURL(view, replace);
  save(); render();
  if (!resume){ $("#page-title")?.focus(); maybeStartTour(); }
}

/* ----- Button handlers ----- */

const handlers = {
  editHourAlerts: (_,id) => openHourAlertSettings(asId(id)),
  gmailStatus:() => GmailAlerts.act("status"),
  gmailConnect:() => GmailAlerts.act("connect"),
  gmailDisconnectPrompt:() => openModal(`<h2>Disconnect Gmail?</h2><p>Scheduled hour alerts will pause for all clubs until an administrator reconnects a sending account.</p><div class="row"><button class="btn secondary" data-act="close">Keep connected</button><button class="btn danger" data-act="gmailDisconnect">Disconnect Gmail</button></div>`),
  gmailDisconnect:() => { closeModal(); GmailAlerts.act("disconnect"); },
  pacePreview:(uid,clubId) => previewHourAlert(clubId,uid),
  composeAnnouncement: () => {
    const user = currentUser();
    if (DB.isVerifiedCoordinator(user)) openModal(announcementForm(), {dismissOnBackdrop:false});
  },
  // Navigation and account
  nav: (v) => {
    if (v !== ui.view){
      ui.clubDraft = null;
      ui.find.cat = "all";
      ui.find.radius = "25";
    }
    const u = currentUser();
    if (v === "news" && (!DB.live || !Sync.outstanding(requiredFeeds("news",u.role)).length)){            // remember what was new, then mark it all read
      ui.newsSeen = readSet(u.id);
      ui.newNotices = new Set(noticesFor(u.id).filter(n => !n.read).map(n => n.id));
      markAllRead(u); save();
    }
    ui.view = v; ui.menu = false; ui.requestedRoute = null; ui.armed = null; closeModal(false);
    if (ui.tour){ completeTour(); ui.tour = null; }
    if (!ui.fromHistory) setPageURL(v);
    render();
    const m = $("#page-title") || $("#main"); if (m) m.focus({preventScroll:true}); window.scrollTo(0, 0);
  },
  workspaceMenu: () => {
    ui.menu = !ui.menu;
    $("#workspace-menu").setAttribute("aria-expanded", String(ui.menu));
  },
  authmode: (v) => navigatePublic(v),
  copyLink: (v) => copyText(v, "the link"),
  downloadQR: (v, title) => downloadQR(v, title),
  shareEvent: (_, id, ev) => shareEvent(asId(id),ev.target.closest("button")),
  startDemo: () => startDemo(),
  resetDemo: () => { try { localStorage.removeItem(DEMO_KEY); } catch(e){} startDemo({replace:true}); toast("Sample data was reset."); },
  togglePassword: (id = "li-pass") => {
    const input = document.getElementById(id);
    const button = input?.parentElement.querySelector(".password-reveal");
    if (!button) return;
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.textContent = show ? "Hide" : "Show";
    button.setAttribute("aria-label", show ? "Hide password" : "Show password");
  },
  checkVerification: (_, __, ev) => runPending("verify-email", "Checking verification…", ev.target.closest("button"),
    () => Cloud.checkVerification(), null, err => toast(Cloud.friendly(err), "bad")),
  resendVerification: (_, __, ev) => runPending("verify-email", "Sending verification email…", ev.target.closest("button"),
    () => Cloud.sendVerification(), () => toast("Check your email for the verification link."), err => toast(Cloud.friendly(err), "bad")),
  retryLoad: () => Cloud.retryLoad(),
  retryGuestEvent: () => loadGuestEvent(),
  retryInbox: () => refreshDiscussions(),
  retryFeeds: types => Sync.retry(types.split(",")),
  retryAllFeeds: () => { closeModal(); Sync.retry(); },
  syncDetails: () => openModal(syncDetails()),
  cloudSignOut: () => Cloud.logout().catch(error => toast(Cloud.friendly(error), "bad")),
  logout: (v) => {
    if (v !== "confirm" && DB.live && currentUser()?.guest) return guestSignOutPrompt();
    closeModal(false);
    clearPageURL(); setPageURL("login",true);
    ui.authMode = "login"; ui.menu = false; ui.armed = null; ui.tour = null; ui.clubDraft = null; ui.cal = TODAY.slice(0, 7); ui.shifts.mode = "list"; ui.ev = {tab:"upcoming",q:""}; ui.find.location = null; ui.find.q = ""; ui.disclosures.clear(); ui.club = undefined; ui.view = "dashboard";
    if (ui.demo){ setPageURL("signup",true); ui.authMode = "signup"; save(); return Cloud.exitDemo(); }
    if (Cloud.enabled) return Cloud.logout().catch(error => toast(Cloud.friendly(error), "bad"));
    state.session.userId = null; save();
    render();
  },
  font: (v) => { state.prefs.font = Math.max(13, Math.min(21, state.prefs.font + +v)); save(); applyPrefs(); },
  contrast: () => { state.prefs.hc = !state.prefs.hc; save(); render(); },
  setTheme: (v) => { state.prefs.theme = v; save(); render(); },
  theme: () => { const order = ["auto", "light", "dark"]; state.prefs.theme = order[(order.indexOf(state.prefs.theme || "auto") + 1) % 3]; save(); render(); },

  // Volunteer sign-ups
  signup: (_, id, ev) => confirmShiftSignup(asId(id), false, ev.target.closest("button")),
  waitlist: (_, id, ev) => confirmShiftSignup(asId(id), true, ev.target.closest("button")),
  cancelShift: (_, id, ev) => confirmShiftCancellation(asId(id), ev.target.closest("button")),
  moreRecords: (_, key) => Sync.next(key),
  moreClubUpdates: () => refreshDiscussions(true),
  dismiss: (_, id) => { const n = state.notices.find(x => x.id === asId(id)); if (n && DB.live) return readNotices([n.id]); if (n) DB.update("notices", n, {read:true}); save(); render(); },

  // Two-step confirm buttons
  arm: (v) => { ui.armed = v; render(); },
  confirm: (v, _, ev) => { const i = v.indexOf(":"), kind = v.slice(0, i), id = asId(v.slice(i + 1)); ui.armed = null; confirmAction(kind, id, ev.target.closest("button")); save(); render(); },

  // Events and check-in
  newEvent: () => {
    const user = currentUser();
    if (!user) return;
    const club = managedClubs(user).find(c => !c.archived);
    if (!DB.isVerifiedCoordinator(user) && !club) return;
    openModal(eventForm(null), {dismissOnBackdrop:false});
  },
  editEvent: (_, id) => {
    const event = eventById(asId(id));
    if (canEditEvent(event)) openModal(eventForm(event), {dismissOnBackdrop:false});
  },
  dupEvent: (_, id) => {                                          // same event, one week later
    const e = eventById(asId(id)), next = e.date < TODAY ? addDays(7) : iso(new Date(parseDate(e.date).getTime() + 7 * 86400000));
    openModal(eventForm({...e, id:null, date:next}), {dismissOnBackdrop:false});
  },
  deleteEvent: (_, id, ev) => confirmEventDeletion(asId(id), ev.target.closest("button")),
  evtab: (v) => { ui.ev.tab = v; render(); },
  goCheckin: (_, id) => {
    const event = eventById(asId(id));
    if (!event || !canManageEvent(event)) return;
    if (DB.live){
      ui.ciEvent=event.id;
      Cloud.syncRosters(state.events);
    }
    openModal(rosterContent(event));
    ui.ciEvent = event.id;
  },
  removeRegistration: (_, id, ev) => {
    const record = state.regs.find(r => r.id === asId(id));
    const event = eventById(record?.eventId);
    if (!event || !canManageEvent(event)) return;
    const key = `attendance:${event.id}`;
    openConfirmation({title:"Remove this volunteer?",event,
      detail:`This cancels the registration for ${rosterPerson(record).name}.`,label:"Remove",key,opener:ev.target.closest("button")}, trigger => {
      const current = state.regs.find(r => r.id === record.id);
      if (!current || !["registered","waitlist"].includes(current.status) || !canManageEvent(event)){
        return confirmationError(trigger,"The roster changed. Review the current registration.");
      }
      const fields = {status:"cancelled",hours:0};
      const done = () => toast("Volunteer removed from this shift.");
      if (DB.live) return runPending(key,"Removing volunteer…",trigger,
        ()=>Cloud.workspace("cancel",{eventId:event.id,userId:current.userId}),done,
        error=>confirmationError(trigger,Cloud.friendly(error)));
      DB.update("regs", current, fields);
      if (!eventHasEnded(event)) fillFromWaitlist(event);
      save(); render(); done();
    });
  },
  mark: (v, id, ev) => {
    const r = state.regs.find(x => x.id === asId(id)), e = eventById(r?.eventId);
    if (!e || !canManageEvent(e) || e.date > TODAY || !["registered","attended","no-show"].includes(v)) return;
    const fields = {status:v, hours:v === "attended" ? duration(e) : 0};
    if (DB.live) return saveLiveRecords(`attendance:${e.id}`, "Saving attendance…", ev.target.closest("button"), "regs",
      [{id:r.id, fields}], () => toast(`Attendance saved for ${userById(r.userId).name}.`));
    DB.update("regs", r, fields); save(); render();
  },
  allPresent: (_, id, ev) => {
    const event = eventById(asId(id));
    if (!event || !canManageEvent(event) || event.date > TODAY) return;
    const ids = activeRegs(event.id).filter(r => r.status === "registered" && r.userId !== currentUser().id).map(r => r.id);
    if (!ids.length) return;
    const hours = duration(event), key = `attendance:${event.id}`;
    const people = `${ids.length} ${ids.length === 1 ? "volunteer" : "volunteers"}`;
    openConfirmation({
      title:"Mark the remaining volunteers present?", event, key, opener:ev.target.closest("button"),
      detail:`${people} will be marked present and each credited with ${fmtH(hours)} service hours.`,
      label:"Confirm attendance",
    }, trigger => {
      const latest = eventById(event.id);
      if (!latest || !canManageEvent(latest) || latest.date > TODAY) return confirmationError(trigger, "Check-in is unavailable for this event.");
      const regs = activeRegs(latest.id).filter(r => r.status === "registered" && r.userId !== currentUser().id);
      if (hours !== duration(latest) || regs.length !== ids.length || regs.some(r => !ids.includes(r.id))){
        return confirmationError(trigger, "The roster changed. Cancel to review who still needs check-in.");
      }
      const fields = {status:"attended", hours};
      const done = () => toast(`Marked ${people} present.`);
      if (DB.live) return saveLiveRecords(key, "Saving attendance…", trigger, "regs", regs.map(r => ({id:r.id, fields})), done);
      regs.forEach(r => DB.update("regs", r, fields));
      save(); render(); done();
    });
  },
  copyEmails: (_, id) => {
    const list = activeRegs(asId(id)).map(r => rosterPerson(r).email).filter(Boolean);
    if (!list.length) return toast("No email addresses to copy yet.", "bad");
    copyText(list.join(", "), `${list.length} email ${list.length === 1 ? "address" : "addresses"}. Paste them into your email's To or Bcc line`);
  },

  // Calendar
  viewMode: (v) => {
    const [key, mode] = v.split(":");
    if (key !== "ev" && key !== "shifts") return;
    ui[key].mode = mode;
    if (key === "shifts" && mode === "calendar"){
      const next = userStats(currentUser().id).upcoming.map(r => eventById(r.eventId)).sort(byDate)[0];
      ui.cal = (next?.date || TODAY).slice(0,7);
    }
    render();
  },
  calMonth: (v) => {
    if (+v === 0) ui.cal = TODAY.slice(0, 7);
    else { const [y, m] = ui.cal.split("-").map(Number); ui.cal = iso(new Date(y, m - 1 + +v, 1)).slice(0, 7); }
    render();
  },
  calEvent: (_, id) => showEventPopup(asId(id)),

  // Event details, calendar file, and concerns
  moreInfo: (_, id) => showEventPopup(asId(id)),
  requestOrganizer: (_, __, ev) => {
    const user = currentUser(), trigger = ev.target.closest("button");
    if (!user || user.guest || isOrganizationOrganizer(user)) return;
    const done = () => { render(); toast("An administrator will review your request."); };
    const fields = {organizer:true,org:"Independent organizer"};
    if (DB.live) return saveLiveRecords("organizer-request","Requesting access…",trigger,"users",[{id:user.id,fields}],done);
    DB.update("users",user,fields); save(); done();
  },
  ics: (_, id) => downloadICS(eventById(asId(id))),
  concern: (_, id) => { openModal(concernForm(eventById(asId(id)))); },
  concerns: () => openModal(concernsModal()),
  resolve: (_, id) => {
    const c = state.concerns.find(x => x.id === asId(id));
    if (DB.live) return Cloud.workspace("resolveConcern",{id:c.id}).catch(err=>toast(Cloud.friendly(err),"bad"));
    DB.update("concerns", c, {status:"resolved"}); save(); render();
    if ($("#modal").innerHTML) openModal(concernsModal());           // refresh the review list
    toast("Concern marked resolved.");
  },
  sampleEvents: () => addSampleEvents(),

  // Clubs
  logHours: (_,id) => openModal(logForm(currentUser(),asId(id))),
  clubService: (_,id) => {
    const user = currentUser(), clubId = asId(id);
    if (!user || !clubsOf(user.id).some(club => club.id === clubId)) return;
    openModal(vClubHours(user,clubId,true));
    ui.modalClub = clubId;
  },
  clubGoal: (_,id) => {
    const club = clubById(asId(id));
    if (club && !isOpenClub(club) && !club.archived && isClubManager(club.id)) openModal(clubForm(club,true),{dismissOnBackdrop:false});
  },
  clubCredit: (_,id) => openClubCredit(id),
  clubHistory: (_,id) => showHistory(asId(id)),
  olderHistory: (_,id,event) => loadHistory(asId(id),event.target.closest("button")),
  manageClub: (_, id) => { ui.vq = ""; ui.club = asId(id); handlers.nav("members"); },
  clubEvents: (_, id) => { ui.club = asId(id); handlers.nav("events"); },
  pickClub: (_, id) => {
    ui.club = id ? asId(id) : null;
    ui.ev.q = ""; ui.vq = "";
    render();
  },
  newClub: () => {
    const u = currentUser();
    if (!canCreateClub(u) || clubsCreatedBy(u).length >= CLUB_LIMIT) return;
    ui.clubDraft = {id:DB.newId("clubs"),step:1,visibility:"private",name:"",short:"",about:"",contact:""};
    clubSetupStep(1);
  },
  clubSetupBack: backClubSetup,
  cancelClubSetup: () => {
    ui.clubDraft = null;
    render();
    document.querySelector('[data-act="newClub"]')?.focus();
  },
  membershipConfirm: (mode,id,ev) => confirmMembershipChange(mode,id,ev.target.closest("button")),
  archiveClub: (_,id,ev) => confirmArchiveClub(asId(id),ev.target.closest("button")),
  clubBroadcast: (_,id) => openClubBroadcast(asId(id)),
  eventBroadcast: (_,id) => {
    if (!DB.isVerifiedCoordinator()) return;
    openModal(announcementForm(), {dismissOnBackdrop:false});
    $("#an-aud").value = id;
  },
  revokeEventLink: (code,_,ev) => revokeEventLink(code,ev.target.closest("button")),
  addOfficer: (_,id) => openAddOfficer(asId(id)),
  qrAccount: () => { ui.qrSigningIn = true; navigatePublic("login"); },
  eventRegistrationGuest: () => {
    ui.eventRegistrationMode = "guest";
    render();
    $("#eg-name")?.focus();
  },
  eventRegistrationAccount: () => {
    ui.eventRegistrationMode = "account";
    render();
    $("#event-account")?.focus();
  },
  returnQR: () => { ui.qrSigningIn = false; navigatePublic("join"); },
  exitWorkspaceInvite: () => {
    clearEventLink();
    if (currentUser()) handlers.nav("dashboard");
    else navigatePublic("landing");
  },
  editClub: (_, id) => openModal(clubForm(clubById(asId(id)))),
  newClubEvent: (_, id) => {
    const club = clubById(asId(id));
    if (!club || club.archived || !isClubManager(club.id)) return;
    openModal(eventForm({id:null,title:"",category:"Other",date:addDays(7),start:"15:30",end:"17:30",location:"",zip:"",slots:10,skills:[],desc:"",clubId:club.id}), {dismissOnBackdrop:false});
  },
  copyCode: (v) => copyText(v, `the join code ${v}`),
  rotateClubCode: (_, id, ev) => confirmClubCode(asId(id),ev.target.closest("button")),
  withdrawLog: (_, id, ev) => confirmHourWithdrawal(asId(id),ev.target.closest("button")),
  approveLog: (_, id, ev) => confirmHourReview(asId(id),"approved","",ev.target.closest("button")),
  rejectLog: (_, id, ev) => {
    const note = (document.getElementById(`note-${id}`) || {}).value || "";
    if (V.text(note.trim(), "the reason", 5, 240, true)){ toast("Enter a reason between 5 and 240 characters.", "bad"); const el = document.getElementById(`note-${id}`); if (el) el.focus(); return; }
    confirmHourReview(asId(id),"rejected",note.trim(),ev.target.closest("button"));
  },
  toggleOfficer: (_, id, ev) => {
    const member = state.memberships.find(m => m.id === id);
    if (!member || isOpenClub(clubById(member.clubId)) || !canManageOwnership(member.clubId) || clubRole(member) !== "officer") return;
    const key = `club-officer:${id}`;
    openConfirmation({title:"Remove officer access?",subject:member.name,
      detail:"They keep their membership and lose management access.",label:"Remove officer access",
      key,opener:ev.target.closest("button")}, trigger => {
      const fields = {role:"member"};
      const done = () => { save(); render(); toast(`${member.name}'s club access was updated.`); };
      if (DB.live) return saveLiveRecords(key,"Updating club access…",trigger,"memberships",[{id,fields}],done);
      DB.update("memberships",member,fields);
      done();
    });
  },

  // Exports and printing
  csv: () => { if (ui.csv) copyCSV(ui.csv.build()); },
  csvDownload: () => { if (ui.csv) downloadCSV(ui.csv.name, ui.csv.build()); },
  clubCsvDownload: (_, id) => downloadClubCSV(asId(id)),
  print: () => printView(ui.ciEvent ? "modal" : "page"),

  // Pop-ups
  toggleDisplaySettings: () => {
    if (activeDisplaySettings()) closeDisplaySettings();
    else openDisplaySettings();
  },
  closeDisplaySettings: () => closeDisplaySettings(),
  close: () => closeModal(),
  dismissConfirmation,
  acceptConfirmation: (_, __, ev) => acceptConfirmation(ev.target.closest("button")),
  overlay: (_, __, ev) => { if (ev.target.classList.contains("overlay")) closeModal(); },

  // Guided tour
  tour: () => startTour(),
  tourStep: (v) => tourStep(+v),
  tourEnd: () => endTour(),
};
