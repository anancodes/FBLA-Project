"use strict";

const {createHash, randomBytes} = require("node:crypto");
const {FieldValue, Timestamp} = require("firebase-admin/firestore");
const {getAuth} = require("firebase-admin/auth");

const {windowLimit} = require("./guard");
const waitlistLimit = 50;
const holdsSpot = new Set(["registered", "attended", "no-show"]);
const managerRoles = new Set(["adviser", "officer"]);
const hash = value => createHash("sha256").update(value).digest("hex");
const token = () => randomBytes(24).toString("hex");
const dateFormat = new Intl.DateTimeFormat("en-CA", {timeZone:"America/Chicago", year:"numeric", month:"2-digit", day:"2-digit"});
const clockFormat = new Intl.DateTimeFormat("en-GB", {timeZone:"America/Chicago", hourCycle:"h23", hour:"2-digit", minute:"2-digit"});
const day = () => dateFormat.format(new Date());
const expiredEvent = e => e.date + "T" + e.end <= day() + "T" + clockFormat.format(new Date());
const emailPattern = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const validId = id => Number.isSafeInteger(id) && id > 0;
const validUid = id => typeof id === "string" && /^[\w-]{1,128}$/.test(id);
const requireValue = (ok, message, status = 400) => {
  if (!ok) throw Object.assign(new Error(message), {status});
};
const validDay = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v || "") &&
  Number.isFinite(Date.parse(v + "T00:00Z")) && new Date(v + "T00:00Z").toISOString().slice(0,10) === v;
const plusDays = (date,n) => new Date(Date.parse(date + "T00:00Z") + n * 86400000).toISOString().slice(0,10);
function text(value, min, max, label, multiline = false){
  const clean = typeof value === "string" ? value.trim() : "";
  const controls = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  requireValue((value == null || typeof value === "string") && clean.length >= min && clean.length <= max && !controls.test(clean), label);
  return clean;
}
function email(value, optional = false){
  const normalized = text(value, optional ? 0 : 3, 254, "Enter a valid email address.").toLowerCase();
  requireValue(optional && !normalized || emailPattern.test(normalized), "Enter a valid email address.");
  return normalized;
}

function workspace(db){
  const limit = windowLimit();
  const doc = (collection,id) => db.collection(collection).doc(String(id));
  const query = (collection,key,value) => db.collection(collection).where(key,"==",value);
  const list = snapshot => snapshot.docs.map(s => ({...s.data(), ref:s.ref}));
  const value = async (ref, tx) => (await (tx ? tx.get(ref) : ref.get())).data();
  const member = (id,uid,tx) => value(doc("memberships",id + "_" + uid),tx);
  const profile = (uid,tx) => value(doc("users",uid),tx);
  const orgManager = p => !!p && !p.guest && (p.admin || ((p.organizer || p.role === "coordinator") && p.verified));
  const isManager = async (club,actor,tx) => !!club && !!actor && !actor.guest &&
    (actor.admin || managerRoles.has((await member(club.id,actor.id,tx))?.role));
  const isAdviser = async (club,actor,tx) => !!club && !!actor && !actor.guest &&
    (actor.admin || (await member(club.id,actor.id,tx))?.role === "adviser");
  const managesEvent = async (event,actor,tx) => event.clubId
    ? isManager(await value(doc("clubs",event.clubId),tx),actor,tx) : orgManager(actor);
  const authenticated = actor => requireValue(actor, "Sign in to continue.", 401);
  const fullAccount = actor => {
    authenticated(actor);
    requireValue(!actor.guest, "Use a verified account for this action.", 403);
  };
  const eventDoc = id => {
    requireValue(validId(id), "Choose a valid event.");
    return doc("events",id);
  };

  async function actorFor(req){
    const bearer = req.get("authorization");
    if (!bearer) return null;
    requireValue(/^Bearer \S+$/.test(bearer), "Sign in again to continue.", 401);
    let auth;
    try { auth = await getAuth().verifyIdToken(bearer.slice(7),true); }
    catch { requireValue(false, "Sign in again to continue.", 401); }
    requireValue(auth.email_verified || auth.firebase?.sign_in_provider === "anonymous", "Verify your email to continue.", 403);
    requireValue(validUid(auth.uid),"Invalid account.",403);
    requireValue(limit(auth.uid,90),"Too many requests. Wait one minute and try again.",429);
    const p = await profile(auth.uid);
    requireValue(p && p.id === auth.uid && (!auth.firebase || auth.firebase.sign_in_provider !== "anonymous" || p.guest === true), "Finish setting up your profile first.", 403);
    return {...p, id:auth.uid, guest:auth.firebase?.sign_in_provider === "anonymous", verifiedEmail:auth.email || ""};
  }

  async function activeClubCount(tx,uid){
    const count = (await tx.get(doc("clubQuotas",uid))).get("activeCount");
    if (Number.isInteger(count) && count >= 0) return count;
    const owned = await tx.get(query("clubs","createdBy",uid));
    return owned.docs.filter(club => !club.get("archived")).length;
  }

  async function createClub(input, actor){
    fullAccount(actor);
    requireValue(validId(input.id), "Invalid club ID.");
    const name = text(input.name,2,80,"Enter a club name from 2 to 80 characters.");
    const about = text(input.about,20,1000,"Enter a description from 20 to 1,000 characters.",true);
    const contact = email(input.contact);
    const short = text(input.short,2,6,"Use 2–6 letters or numbers for the short name.").toUpperCase();
    requireValue(/^[A-Z0-9]{2,6}$/.test(short), "Use 2–6 letters or numbers for the short name.");
    requireValue(["private","public"].includes(input.visibility), "Choose a club type.");
    let req = null;
    if (input.req != null){
      requireValue(input.visibility === "private", "Only private clubs have member hour requirements.");
      requireValue(typeof input.req === "object" && !Array.isArray(input.req), "Invalid hour settings.");
      const {hours,label,start,end,emailAlerts,alertGap} = input.req;
      requireValue(typeof hours === "number" && hours >= .25 && hours <= 500 &&
        validDay(start) && validDay(end) && end > start && typeof emailAlerts === "boolean" &&
        (alertGap === undefined || typeof alertGap === "number" && Number.isInteger(alertGap * 4) && alertGap >= .25 && alertGap <= hours),
        "Check the club's service-hour settings.");
      req = {hours,label:text(label,2,30,"Enter a term name."),start,end,emailAlerts,...(alertGap === undefined ? {} : {alertGap})};
    }
    const id = input.id;
    const lock = doc("clubQuotas",actor.id);
    const code = input.visibility === "private" ? short + "-" + randomBytes(6).toString("hex").toUpperCase() : null;
    await db.runTransaction(async tx => {
      const existing = await tx.get(doc("clubs",id));
      if (existing.exists){
        requireValue(existing.get("createdBy") === actor.id, "Try creating this club again.", 409);
        return;
      }
      requireValue(!input.createdBy || input.createdBy === actor.id,"Invalid club owner.",403);
      const count = await activeClubCount(tx,actor.id);
      requireValue(count < 4, "You can have up to four active clubs you created.", 409);
      tx.set(lock,{activeCount:count+1,updatedAt:FieldValue.serverTimestamp()});
      tx.create(doc("clubs",id),{id,name,about,short,contact,visibility:input.visibility,req,createdBy:actor.id});
      tx.create(doc("memberships",id + "_" + actor.id),
        {id:id + "_" + actor.id,clubId:id,userId:actor.id,role:"adviser",name:actor.name,email:actor.email,joinedAt:day()});
      if (code){
        tx.create(doc("clubSecrets",id),{code});
        tx.create(doc("joinCodes",code),{clubId:id});
      }
    },{maxAttempts:8});
    return {id};
  }

  async function archiveClub({clubId,archived}, actor){
    fullAccount(actor);
    requireValue(validId(clubId) && typeof archived === "boolean", "Choose a club.");
    await db.runTransaction(async tx => {
      const ref = doc("clubs",clubId), club = await value(ref,tx);
      requireValue(club && (club.createdBy === actor.id || actor.admin), "Only the club owner can archive or restore it.", 403);
      if (!!club.archived === archived) return;
      const count = await activeClubCount(tx,club.createdBy);
      if (!archived) requireValue(count < 4, "Archive another club before restoring this one.", 409);
      tx.set(doc("clubQuotas",club.createdBy),{activeCount:Math.max(0,count+(archived ? -1 : 1)),updatedAt:FieldValue.serverTimestamp()});
      tx.update(ref,{archived});
    });
    return {ok:true};
  }

  async function creditClubHours({id,clubId,userId,date,hours,activity}, actor){
    fullAccount(actor);
    requireValue(validId(id) && validId(clubId) && validUid(userId) && userId !== actor.id,
      "Choose another club member.");
    const today = day();
    requireValue(validDay(date) && date <= today && date >= plusDays(today,-365), "Choose a service date within the past year.");
    requireValue(typeof hours === "number" && hours >= .25 && hours <= 24 && Number.isInteger(hours*4),
      "Enter 0.25 to 24 hours in quarter-hour increments.");
    const description = text(activity,10,400,"Describe the service in 10 to 400 characters.",true);
    const ref = doc("hourLogs",id);
    return db.runTransaction(async tx => {
      const club = await value(doc("clubs",clubId),tx);
      requireValue(club && club.visibility !== "public" && !club.archived && await isManager(club,actor,tx), "Only active club managers can add hours.",403);
      const recipient = await member(clubId,userId,tx);
      requireValue(recipient, "This person is no longer a member of the club.",404);
      const previous = await value(ref,tx);
      if (previous){
        requireValue(previous.creditedBy === actor.id && previous.clubId === clubId && previous.userId === userId &&
          previous.hours === hours && previous.date === date && previous.activity === description, "This hour entry already exists.",409);
        return previous;
      }
      const at = new Date().toISOString(), noticeId = "club-credit-" + id;
      const record = {id,clubId,userId,name:recipient.name,date,hours,place:club.name,activity:description,supervisor:actor.name,
        contact:club.contact || "",status:"approved",at,source:"coordinator",creditedBy:actor.id,reviewedBy:actor.name,reviewedAt:today};
      tx.create(ref,record);
      tx.create(doc("notices",noticeId),{id:noticeId,userId,clubId,read:false,at,
        text:`${club.name} added ${hours} approved hours for ${description}`.slice(0,1000)});
      return record;
    });
  }

  async function reviewHours({id,status,note},actor){
    fullAccount(actor);
    requireValue(validId(id) && ["approved","rejected"].includes(status),"Choose an hour entry and decision.");
    const reason = text(note,status === "rejected" ? 5 : 0,240,"Enter a reason from 5 to 240 characters.",true);
    return db.runTransaction(async tx => {
      const ref = doc("hourLogs",id), entry = await value(ref,tx);
      requireValue(entry && entry.userId !== actor.id,"Choose someone else’s hour entry.",403);
      const club = await value(doc("clubs",entry.clubId),tx);
      requireValue(club && club.visibility !== "public" && !club.archived && await isManager(club,actor,tx),"Only this club’s managers can review hours.",403);
      if (entry.status !== "pending"){
        requireValue(entry.status === status && entry.reviewerId === actor.id && entry.note === reason,"This entry was already reviewed.",409);
        return {ok:true};
      }
      tx.update(ref,{status,reviewerId:actor.id,reviewedBy:actor.name,reviewedAt:day(),note:reason});
      const key = "log-" + id + "-" + status;
      const message = club.name + (status === "approved" ? " approved " : " declined ") + entry.hours +
        " hours at " + entry.place + (reason ? ". " + reason : ".");
      tx.create(doc("notices",key),{id:key,userId:entry.userId,clubId:club.id,read:false,at:new Date().toISOString(),text:message});
      return {ok:true};
    });
  }

  async function createLink({eventId}, actor){
    fullAccount(actor);
    const code = token(), ref = doc("workspaceLinks",hash(code));
    return db.runTransaction(async tx => {
      const event = await value(eventDoc(eventId),tx);
      requireValue(event && await managesEvent(event,actor,tx), "You can share events you manage.", 403);
      requireValue(!expiredEvent(event), "This event has ended.", 409);
      const club = event.clubId && await value(doc("clubs",event.clubId),tx);
      requireValue(!club?.archived, "Restore this club before sharing an event.", 409);
      const pointer = doc("eventLinks",eventId), existing = await value(pointer,tx);
      const previous = existing && await value(doc("workspaceLinks",hash(existing.code)),tx);
      if (previous && !previous.revoked && previous.expiresAt.toMillis() > Date.now() &&
          await managesEvent(event,await profile(previous.createdBy,tx),tx)) return {code:existing.code};
      if (previous && !previous.revoked) tx.update(doc("workspaceLinks",hash(existing.code)),{revoked:true});
      tx.set(pointer,{code});
      tx.create(ref,{kind:"event",eventId,createdBy:actor.id,expiresAt:Timestamp.fromMillis(Date.now()+365*86400000)});
      return {code};
    });
  }

  async function createCoordinatorInvite({clubId,address}, actor){
    fullAccount(actor);
    requireValue(validId(clubId), "Choose a club.");
    const code = token(), inviteEmail = email(address,true);
    await db.runTransaction(async tx => {
      const club = await value(doc("clubs",clubId),tx);
      requireValue(club && !club.archived && await isAdviser(club,actor,tx), "Only advisers can invite coordinators.",403);
      tx.create(doc("workspaceLinks",hash(code)),{kind:"coordinator",clubId,inviteEmail,createdBy:actor.id,
        expiresAt:Timestamp.fromMillis(Date.now()+7*86400000)});
    });
    return {code};
  }

  async function readLink({code}, kind, tx){
    requireValue(typeof code === "string" && /^[0-9a-f]{48}$/.test(code), "This link is incomplete.", 404);
    const link = await value(doc("workspaceLinks",hash(code)),tx);
    requireValue(link?.kind === kind && !link.revoked && link.expiresAt.toMillis() > Date.now(), "This link has expired or was turned off.", 404);
    return link;
  }

  async function revokeLink({code},actor){
    fullAccount(actor);
    requireValue(typeof code === "string" && /^[0-9a-f]{48}$/.test(code), "This link is incomplete.");
    const ref = doc("workspaceLinks",hash(code));
    const link = await value(ref);
    const event = link?.kind === "event" && await value(eventDoc(link.eventId));
    requireValue(link?.createdBy === actor.id || event && await managesEvent(event,actor) || actor.admin && link, "You can revoke links you created.", 403);
    await ref.update({revoked:true});
    return {ok:true};
  }

  async function acceptCoordinator({code},actor){
    fullAccount(actor);
    return db.runTransaction(async tx => {
      const link = await readLink({code},"coordinator",tx);
      const club = await value(doc("clubs",link.clubId),tx);
      requireValue(club && !club.archived && await isAdviser(club,await profile(link.createdBy,tx),tx), "This invitation is unavailable.", 404);
      requireValue(!link.inviteEmail || link.inviteEmail === actor.verifiedEmail.toLowerCase(), "Sign in with the email on this invitation.", 403);
      const id = club.id + "_" + actor.id, ref = doc("memberships",id), existing = await value(ref,tx);
      if (link.usedBy){
        requireValue(link.usedBy === actor.id && managerRoles.has(existing?.role), "This invitation has already been used.",409);
        return {id:club.id,name:club.name};
      }
      if (!existing || existing.role === "member") tx.set(ref,{id,clubId:club.id,userId:actor.id,role:"officer",
        name:actor.name,email:actor.email,joinedAt:existing?.joinedAt || day()});
      tx.update(doc("workspaceLinks",hash(code)),{usedBy:actor.id});
      return {id:club.id,name:club.name};
    });
  }

  async function linkedEvent(input, tx){
    const {code, legacyEventId, legacyKind} = input;
    requireValue(typeof code === "string" && (!legacyKind || validId(legacyEventId)), "Invalid event link.",404);
    let link;
    if (legacyKind === "club" && /^[A-Z0-9]{2,6}-([A-Z0-9]{6}|[A-Z0-9]{12})$/.test(code)){
      const old = await value(doc("joinCodes",code),tx);
      const secret = old && await value(doc("clubSecrets",old.clubId),tx);
      if (secret?.code === code) link = {eventId:legacyEventId,clubId:old.clubId};
    } else if (legacyKind === "organization" && /^[A-Z0-9]{12}$/.test(code)){
      const old = await value(doc("invites",code),tx);
      if (old?.active) link = {eventId:legacyEventId,createdBy:old.createdBy};
    } else link = await readLink(input,"event",tx);
    requireValue(link && validId(link.eventId), "This event link has expired or was turned off.",404);
    const event = await value(eventDoc(link.eventId),tx);
    const club = event?.clubId && await value(doc("clubs",event.clubId),tx);
    requireValue(event && !expiredEvent(event) && !club?.archived, "This event is no longer accepting sign-ups.", 404);
    requireValue(!event.clubId || club, "This club is unavailable.",404);
    requireValue(legacyKind !== "club" || club?.visibility !== "public", "This code is no longer available.",404);
    requireValue(legacyKind !== "organization" || !event.clubId, "This link is for organization events.",404);
    const valid = link.clubId ? event.clubId === link.clubId : await managesEvent(event,await profile(link.createdBy,tx),tx);
    requireValue(valid, "This invitation is unavailable.", 404);
    return event;
  }

  async function eventPreview(input){
    const event = await linkedEvent(input);
    const {id,title,date,start,end,location,desc,slots,registeredCount,bring,wear,minAge} = event;
    return {event:{id,title,date,start,end,location,desc,slots,registeredCount,bring,wear,minAge}};
  }

  // Only active rows count. A cancelled registration history must not amplify every request.
  const roster = async (tx,id) => list(await tx.get(query("regs","eventId",id)
    .where("status","in",[...holdsSpot,"waitlist"])));
  // Find overlapping events once per transaction, regardless of the number of candidates.
  // Scope this read to the event day so a member's entire history isn't retrieved.
  function conflictCheck(tx,event){
    let overlaps;
    return async uid => {
      if (!overlaps){
        const sameDay = await tx.get(query("events","date",event.date).select("id","start","end").limit(301));
        requireValue(sameDay.size <= 300,"Too many shifts to check this date. Contact your organizer.",409);
        overlaps = list(sameDay).filter(e => e.id !== event.id && e.start < event.end && event.start < e.end).map(e => e.id);
      }
      for (let i=0;i<overlaps.length;i+=30){
        const booked = await tx.get(query("regs","userId",uid).where("status","==","registered")
          .where("eventId","in",overlaps.slice(i,i+30)).limit(1));
        if (!booked.empty) return true;
      }
      return false;
    };
  }
  const firstInLine = (a,b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0) || String(a.id).localeCompare(String(b.id));
  const waiters = records => records.filter(r => r.status === "waitlist").sort(firstInLine);
  const occupied = records => records.filter(r => holdsSpot.has(r.status)).length;
  async function promote(tx,event,records,conflict = conflictCheck(tx,event)){
    let open = event.slots - occupied(records);
    const promoted = [];
    if (open <= 0 || expiredEvent(event) || !records.some(r=>r.status==="waitlist")) return promoted;
    const club = event.clubId && await value(doc("clubs",event.clubId),tx);
    if (event.clubId && (!club || club.archived)) return promoted;
    for (const record of waiters(records)){
      if (open <= 0) break;
      if (!record.guestEmail){
        await tx.get(doc("bookingLocks",record.userId));
        if ((club && club.visibility !== "public" && !record.linked && !await member(club.id,record.userId,tx))) continue;
        if (await conflict(record.userId)) continue;
      }
      promoted.push(record);
      open--;
    }
    return promoted;
  }
  function applyPromotions(tx,event,promoted){
    for (const r of promoted){
      tx.update(r.ref,{status:"registered"});
      if (!r.guestEmail){
        tx.set(doc("bookingLocks",r.userId),{updatedAt:FieldValue.serverTimestamp()});
        const id = "spot-" + r.id;
        tx.set(doc("notices",id),{id,userId:r.userId,clubId:event.clubId || null,
          text:"A spot opened up. You're signed up for " + event.title + " on " + event.date + ".",
          at:new Date().toISOString(),read:false});
      }
    }
  }

  async function register(input,actor){
    const viaLink = typeof input.code === "string", guest = !actor;
    if (guest) requireValue(viaLink, "Use an event link to sign up as a guest.", 403);
    else authenticated(actor);
    const comments = text(input.comments,0,500,"Use 500 characters or fewer for comments.",true);
    const guestEmail = guest ? email(input.email) : "";
    const guestName = guest ? text(input.name,2,80,"Enter your full name.") : "";
    return db.runTransaction(async tx => {
      const event = viaLink ? await linkedEvent(input,tx) : await value(eventDoc(input.eventId),tx);
      requireValue(event && !expiredEvent(event), "This event is no longer accepting sign-ups.", 404);
      const club = event.clubId && await value(doc("clubs",event.clubId),tx);
      requireValue((!event.clubId || club && !club.archived) && (viaLink || !event.clubId || club?.visibility === "public" || await member(event.clubId,actor.id,tx)),
        "This event is private.", 403);
      if (!event.clubId && !viaLink) requireValue((await value(doc("organizers",event.postedBy),tx))?.verified ||
        orgManager(await profile(event.postedBy,tx)), "This organizer has not been verified.", 403);
      const uid = guest ? "guest_" + hash(event.id + ":" + guestEmail).slice(0,32) : actor.id;
      const lock = !guest && doc("bookingLocks",uid);
      if (lock) await tx.get(lock);
      const records = await roster(tx,event.id);
      const existing = records.find(r => r.userId === uid && r.status !== "cancelled");
      if (existing){
        requireValue(existing.status === "registered" || existing.status === "waitlist", "You already have a record for this event.",409);
        return {status:existing.status, position:existing.status === "waitlist" ? waiters(records).indexOf(existing)+1 : 0};
      }
      requireValue(occupied(records) < event.slots || waiters(records).length < waitlistLimit,
        "This shift and its waitlist are full.",409);
      const conflict = conflictCheck(tx,event);
      if (!guest) requireValue(!await conflict(uid), "This event overlaps another sign-up on your schedule.", 409);
      const promoted = await promote(tx,event,records,conflict);
      const count = occupied(records) + promoted.length;
      const status = count < event.slots ? "registered" : "waitlist";
      const id = event.id + "_" + uid;
      tx.set(doc("regs",id),{id,userId:uid,eventId:event.id,status,hours:0,comments,linked:viaLink,
        ...(guest ? {guestName,guestEmail} : {participantName:actor.name,participantEmail:actor.email}),
        createdAt:FieldValue.serverTimestamp()});
      tx.update(eventDoc(event.id),{registeredCount:count + Number(status === "registered")});
      if (lock) tx.set(lock,{updatedAt:FieldValue.serverTimestamp()});
      applyPromotions(tx,event,promoted);
      return {status,position:status === "waitlist" ? waiters(records).length - promoted.length + 1 : 0};
    });
  }

  async function walkIn({eventId,userId,hours}, actor){
    fullAccount(actor);
    requireValue(validUid(userId) && userId !== actor.id,"Choose another volunteer.",403);
    return db.runTransaction(async tx => {
      const event = await value(eventDoc(eventId),tx);
      requireValue(event && await managesEvent(event,actor,tx),"This roster is unavailable.",403);
      const toMinutes = time => Number(time.slice(0,2))*60 + Number(time.slice(3));
      const earned = (toMinutes(event.end) - toMinutes(event.start))/60;
      requireValue(event.date <= day() && hours === earned,"Review the event time before adding this volunteer.",409);
      if (event.clubId){
        const club = await value(doc("clubs",event.clubId),tx);
        requireValue(club && !club.archived && (club.visibility === "public" ? orgManager(actor) : await member(club.id,userId,tx)),
          "Use the event signup link to add this volunteer.",403);
      }
      const user = await profile(userId,tx);
      requireValue(user,"This account is unavailable.",404);
      const records = await roster(tx,eventId);
      const existing = records.find(r=>r.userId === userId);
      if (existing?.status === "attended") return {ok:true};
      requireValue(!existing || existing.status === "waitlist","Check this volunteer in on the roster.",409);
      const count = occupied(records);
      requireValue(count < event.slots,"The shift is full.",409);
      const id = eventId + "_" + userId;
      tx.set(doc("regs",id),{id,userId,eventId,status:"attended",hours:earned,
        participantName:user.name,participantEmail:user.email || "",createdAt:FieldValue.serverTimestamp()});
      tx.update(eventDoc(eventId),{registeredCount:count+1});
      return {ok:true};
    });
  }

  async function cancel({eventId,userId},actor){
    authenticated(actor);
    const removing = userId !== undefined;
    const uid = removing ? userId : actor.id;
    requireValue(validUid(uid),"Choose a volunteer.");
    return db.runTransaction(async tx => {
      const event = await value(eventDoc(eventId),tx);
      if (removing){
        fullAccount(actor);
        requireValue(event && await managesEvent(event,actor,tx),"This roster is unavailable.",403);
      } else requireValue(event && !expiredEvent(event), "This event has ended.",409);
      const lock = doc("bookingLocks",uid);
      await tx.get(lock);
      const records = await roster(tx,eventId);
      const current = records.find(r => r.userId === uid && ["registered","waitlist"].includes(r.status));
      if (!current) return {ok:true};
      const remaining = records.filter(r => r !== current);
      const promoted = await promote(tx,event,remaining);
      tx.update(current.ref,{status:"cancelled"});
      tx.set(lock,{updatedAt:FieldValue.serverTimestamp()});
      tx.update(eventDoc(eventId),{registeredCount:occupied(remaining)+promoted.length});
      applyPromotions(tx,event,promoted);
      return {ok:true};
    });
  }

  async function reconcile(eventId){
    if (!validId(eventId)) return;
    await db.runTransaction(async tx => {
      const ref = eventDoc(eventId), event = await value(ref,tx);
      if (!event) return;
      const records = await roster(tx,eventId);
      const promoted = await promote(tx,event,records);
      const count = occupied(records) + promoted.length;
      if (count !== event.registeredCount) tx.update(ref,{registeredCount:count});
      applyPromotions(tx,event,promoted);
    });
  }

  async function positions({eventIds}, actor){
    authenticated(actor);
    requireValue(Array.isArray(eventIds) && eventIds.length <= 50 && eventIds.every(validId), "Invalid waitlist request.");
    const requested = new Set(eventIds);
    if (!requested.size) return {};
    const ids = [], input = [...requested];
    for (let i=0;i<input.length;i+=30){
      const mine = await query("regs","userId",actor.id).where("status","==","waitlist")
        .where("eventId","in",input.slice(i,i+30)).select("eventId").get();
      ids.push(...mine.docs.map(r=>r.get("eventId")));
    }
    return Object.fromEntries(await Promise.all(ids.map(async id => {
      const records = list(await query("regs","eventId",id).where("status","==","waitlist")
        .select("createdAt","userId","id","status").get());
      return [id,waiters(records).findIndex(record => record.userId === actor.id)+1];
    })));
  }
  async function myEvents({eventIds},actor){
    authenticated(actor);
    requireValue(Array.isArray(eventIds) && eventIds.length <= 50 && eventIds.every(validId), "Invalid bookings request.");
    const ids = [...new Set(eventIds)], found = [];
    for (let i=0;i<ids.length;i+=30){
      const records = list(await query("regs","userId",actor.id).where("eventId","in",ids.slice(i,i+30)).get());
      for (const r of records) if (r.status !== "cancelled") found.push(r.eventId);
    }
    return (await Promise.all([...new Set(found)].map(id=>value(eventDoc(id))))).filter(Boolean);
  }

  async function deleteEvent({eventId}, actor){
    fullAccount(actor);
    const ref = eventDoc(eventId), deletion = doc("eventDeletions",eventId);
    await db.runTransaction(async tx=>{
      const event = await value(ref,tx);
      if (!event){
        const previous = await value(deletion,tx);
        requireValue(previous?.removedBy === actor.id, "This event is unavailable.",404);
        return;
      }
      requireValue(await managesEvent(event,actor,tx), "You can only delete events you manage.",403);
      requireValue(!expiredEvent(event), "Past events cannot be deleted.",409);
      tx.create(deletion,{title:event.title,date:event.date,clubId:event.clubId || null,removedBy:actor.id,upcoming:event.date>=day(),at:new Date().toISOString()});
      tx.delete(ref);
    });
    return {ok:true};
  }
  function eventNotice(record,event,id,message,at){
    return {id,userId:record.userId,text:message,at,read:false,clubId:event.clubId || null};
  }
  async function cleanEvent(eventId,deletion){
    const [registrations,announcements] = await Promise.all([
      query("regs","eventId",eventId).get(),query("announcements","audience",String(eventId)).get()
    ]);
    for (let i=0;i<registrations.size;i+=200){
      const batch = db.batch();
      for (const snapshot of registrations.docs.slice(i,i+200)){
        const r = snapshot.data(), noticeId = "cancelled-" + r.id;
        if (deletion.upcoming && !r.guestEmail && (holdsSpot.has(r.status) || r.status==="waitlist")){
          batch.set(doc("notices",noticeId),
            eventNotice(r,deletion,noticeId,`The organizer cancelled ${deletion.title} on ${deletion.date}.`,deletion.at));
        }
        batch.delete(snapshot.ref);
      }
      await batch.commit();
    }
    for (let i=0;i<announcements.size;i+=400){
      const batch = db.batch();
      for (const snapshot of announcements.docs.slice(i,i+400)) batch.delete(snapshot.ref);
      await batch.commit();
    }
  }
  async function notifyEventChanges(event,eventVersion){
    const current = await value(eventDoc(event.id));
    if (!current || ["date","start","end","location","zip"].some(k => current[k] !== event[k])) return;
    const at = new Date().toISOString(), registrations = await query("regs","eventId",event.id)
      .where("status","in",["registered","waitlist"]).get();
    const recipients = list(registrations).filter(r => !r.guestEmail && ["registered","waitlist"].includes(r.status));
    const writer = db.bulkWriter();
    const notices = recipients.map(r => {
      const id = "updated-" + hash(eventVersion + ":" + r.id).slice(0,32);
      const message = `${event.title} changed. It now takes place on ${event.date} from ${event.start} to ${event.end} at ${event.location}.`;
      return writer.create(doc("notices",id),eventNotice(r,event,id,message,at)).catch(error => {
        if (error.code !== 6) throw error;
      });
    });
    await Promise.all([...notices,writer.close()]);
  }

  const {discussionActions} = require("./workspace-discussions");
  const operations = {ready:async () => ({version:1}),createClub,archiveClub,creditClubHours,reviewHours,createLink,createCoordinatorInvite,revokeLink,acceptCoordinator,eventPreview,register,cancel,walkIn,positions,myEvents,deleteEvent,
    ...discussionActions({db,doc,query,list,value,member,isManager,fullAccount,orgManager,managesEvent,roster,profile})};
  return {reconcile,cleanEvent,notifyEventChanges, async request(req,res){
    res.set("Cache-Control","no-store");
    try {
      requireValue(req.method === "POST","Use POST for this request.",405);
      const action = req.path.replace(/^\/+|\/+$/g,"");
      requireValue(Object.hasOwn(operations,action),"Unknown action.",404);
      requireValue(req.body && typeof req.body === "object" && !Array.isArray(req.body),"Invalid request.");
      const actor = ["eventPreview","ready"].includes(action) ? null : await actorFor(req);
      if (actor && ["register","positions","myEvents","clubAnnouncementList","createCoordinatorInvite","postClubAnnouncement","postAnnouncement"].includes(action)){
        requireValue(limit(action+":"+actor.id,20),"Too many requests. Wait one minute and try again.",429);
      }
      res.json(await operations[action](req.body,actor));
    } catch (err){
      if (!err.status) console.error("VolunteerHub workspace request failed",err.code || err.name);
      res.status(err.status || 503).json({error:err.status ? err.message : "VolunteerHub could not complete that request. Try again."});
    }
  }};
}

module.exports = {workspace,validId,validUid,requireValue,text,day,plusDays,managerRoles};
