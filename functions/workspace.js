"use strict";

const {createHash, randomBytes} = require("node:crypto");
const {FieldValue, Timestamp} = require("firebase-admin/firestore");
const {getAuth} = require("firebase-admin/auth");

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
const validDay = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") &&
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
  const doc = (collection,id) => db.collection(collection).doc(String(id));
  const query = (collection,key,value) => db.collection(collection).where(key,"==",value);
  const list = snapshot => snapshot.docs.map(s => ({...s.data(), ref:s.ref}));
  const value = async (ref, tx) => (await (tx ? tx.get(ref) : ref.get())).data();
  const member = (id,uid,tx) => value(doc("memberships",id + "_" + uid),tx);
  const profile = (uid,tx) => value(doc("users",uid),tx);
  const orgManager = p => !!p && !p.guest && (p.admin || ((p.organizer || p.role === "coordinator") && p.verified));
  const isManager = async (club,actor,tx) => !!club && !!actor && !actor.guest &&
    (actor.admin || managerRoles.has((await member(club.id,actor.id,tx))?.role));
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
    try { auth = await getAuth().verifyIdToken(bearer.slice(7)); }
    catch { requireValue(false, "Sign in again to continue.", 401); }
    requireValue(auth.email_verified || auth.firebase?.sign_in_provider === "anonymous", "Verify your email to continue.", 403);
    const p = await profile(auth.uid);
    requireValue(p, "Finish setting up your profile first.", 403);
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
    requireValue(["private","public"].includes(input.visibility), "Choose who can see club events.");
    let req = null;
    if (input.req){
      const {hours,label,start,end,emailAlerts,alertGap} = input.req;
      requireValue(typeof hours === "number" && hours >= .25 && hours <= 500 &&
        validDay(start) && validDay(end) && end > start && typeof emailAlerts === "boolean" &&
        (alertGap === undefined || Number.isInteger(alertGap * 4) && alertGap >= .25 && alertGap <= hours),
        "Check the club's service-hour settings.");
      req = {hours,label:text(label,2,30,"Enter a term name."),start,end,emailAlerts,...(alertGap === undefined ? {} : {alertGap})};
    }
    const id = input.id;
    const lock = doc("clubQuotas",actor.id);
    const code = short + "-" + randomBytes(6).toString("hex").toUpperCase();
    await db.runTransaction(async tx => {
      const existing = await tx.get(doc("clubs",id));
      if (existing.exists){
        requireValue(existing.get("createdBy") === actor.id, "Try creating this club again.", 409);
        return;
      }
      const count = await activeClubCount(tx,actor.id);
      requireValue(count < 5, "You can have up to five active clubs you created.", 409);
      tx.set(lock,{activeCount:count+1,updatedAt:FieldValue.serverTimestamp()});
      tx.create(doc("clubs",id),{id,name,about,short,contact,visibility:input.visibility,req,createdBy:actor.id});
      tx.create(doc("memberships",id + "_" + actor.id),
        {id:id + "_" + actor.id,clubId:id,userId:actor.id,role:"adviser",name:actor.name,email:actor.email,joinedAt:day()});
      tx.create(doc("clubSecrets",id),{code});
      tx.create(doc("joinCodes",code),{clubId:id});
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
      if (!archived) requireValue(count < 5, "Archive another club before restoring this one.", 409);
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
      requireValue(club && !club.archived && await isManager(club,actor,tx), "Only active club managers can add hours.",403);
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
    const code = token(), club = await value(doc("clubs",clubId)), inviteEmail = email(address,true);
    requireValue(club && !club.archived && await isManager(club,actor), "You can invite coordinators to active clubs you manage.",403);
    await doc("workspaceLinks",hash(code)).create({kind:"coordinator",clubId,inviteEmail,createdBy:actor.id,
      expiresAt:Timestamp.fromMillis(Date.now()+7*86400000)});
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
      requireValue(club && !club.archived && await isManager(club,await profile(link.createdBy,tx),tx), "This invitation is unavailable.", 404);
      requireValue(!link.inviteEmail || link.inviteEmail === actor.verifiedEmail.toLowerCase(), "Sign in with the email on this invitation.", 403);
      const id = club.id + "_" + actor.id, ref = doc("memberships",id), existing = await value(ref,tx);
      requireValue(!link.usedBy || link.usedBy === actor.id, "This invitation has already been used.", 409);
      if (!existing || existing.role === "member") tx.set(ref,{id,clubId:club.id,userId:actor.id,role:"officer",
        name:actor.name,email:actor.email,joinedAt:existing?.joinedAt || day()});
      tx.update(doc("workspaceLinks",hash(code)),{usedBy:actor.id});
      return {id:club.id,name:club.name};
    });
  }

  async function linkedEvent(input, tx){
    const {code, legacyEventId, legacyKind} = input;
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
    const valid = link.clubId ? event.clubId === link.clubId : await managesEvent(event,await profile(link.createdBy,tx),tx);
    requireValue(valid, "This invitation is unavailable.", 404);
    return event;
  }

  async function eventPreview(input){
    const event = await linkedEvent(input);
    const {id,title,date,start,end,location,desc,slots,registeredCount,bring,wear,minAge} = event;
    const org = await value(doc("settings","org"));
    return {event:{id,title,date,start,end,location,desc,slots,registeredCount,bring,wear,minAge}, waiver:org?.waiver};
  }

  async function hasConflict(tx,uid,event){
    const bookings = list(await tx.get(query("regs","userId",uid))).filter(r => r.eventId !== event.id && r.status === "registered");
    const others = await Promise.all(bookings.map(r => value(eventDoc(r.eventId),tx)));
    return others.some(other => other?.date === event.date && other.start < event.end && event.start < other.end);
  }
  const firstInLine = (a,b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0) || String(a.id).localeCompare(String(b.id));
  const waiters = records => records.filter(r => r.status === "waitlist").sort(firstInLine);
  const occupied = records => records.filter(r => holdsSpot.has(r.status)).length;
  async function promote(tx,event,records){
    let open = event.slots - occupied(records);
    const promoted = [];
    if (expiredEvent(event)) return promoted;
    for (const record of waiters(records)){
      if (open <= 0) break;
      if (!record.guestEmail){
        await tx.get(doc("bookingLocks",record.userId));
        const club = event.clubId && await value(doc("clubs",event.clubId),tx);
        if (club?.archived || (club && club.visibility !== "public" && !record.linked && !await member(club.id,record.userId,tx))) continue;
        if (await hasConflict(tx,record.userId,event)) continue;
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
    if (guest || (!actor?.waiverAt && actor?.role !== "volunteer")) requireValue((!guest || viaLink) && input.waiver === true, "Accept the volunteer waiver to continue.");
    else authenticated(actor);
    const comments = text(input.comments,0,500,"Use 500 characters or fewer for comments.",true);
    const guestEmail = guest ? email(input.email) : "";
    const guestName = guest ? text(input.name,2,80,"Enter your full name.") : "";
    return db.runTransaction(async tx => {
      const event = viaLink ? await linkedEvent(input,tx) : await value(eventDoc(input.eventId),tx);
      requireValue(event && !expiredEvent(event), "This event is no longer accepting sign-ups.", 404);
      const club = event.clubId && await value(doc("clubs",event.clubId),tx);
      requireValue(!club?.archived && (viaLink || !event.clubId || club?.visibility === "public" || await member(event.clubId,actor.id,tx)),
        "This event is private.", 403);
      if (!event.clubId && !viaLink) requireValue((await value(doc("organizers",event.postedBy),tx))?.verified ||
        orgManager(await profile(event.postedBy,tx)), "This organizer has not been verified.", 403);
      const uid = guest ? "guest_" + hash(event.id + ":" + guestEmail).slice(0,32) : actor.id;
      const lock = !guest && doc("bookingLocks",uid);
      if (lock) await tx.get(lock);
      const records = list(await tx.get(query("regs","eventId",event.id)));
      const existing = records.find(r => r.userId === uid && r.status !== "cancelled");
      if (existing){
        requireValue(guest || existing.status === "registered" || existing.status === "waitlist", "You already have a record for this event.",409);
        return {status:existing.status, position:existing.status === "waitlist" ? waiters(records).indexOf(existing)+1 : 0};
      }
      if (!guest) requireValue(!await hasConflict(tx,uid,event), "This event overlaps another sign-up on your schedule.", 409);
      const promoted = await promote(tx,event,records);
      const count = occupied(records) + promoted.length;
      const status = count < event.slots ? "registered" : "waitlist";
      const id = event.id + "_" + uid;
      tx.set(doc("regs",id),{id,userId:uid,eventId:event.id,status,hours:0,comments,linked:viaLink,
        ...(guest ? {guestName,guestEmail,waiverAt:new Date().toISOString()} : {participantName:actor.name,participantEmail:actor.email}),
        createdAt:FieldValue.serverTimestamp()});
      tx.update(eventDoc(event.id),{registeredCount:count + Number(status === "registered")});
      if (lock) tx.set(lock,{updatedAt:FieldValue.serverTimestamp()});
      if (actor && !actor.waiverAt && input.waiver === true) tx.update(doc("users",uid),{waiverAt:new Date().toISOString()});
      applyPromotions(tx,event,promoted);
      return {status,position:status === "waitlist" ? waiters(records).length - promoted.length + 1 : 0};
    });
  }

  async function cancel({eventId},actor){
    authenticated(actor);
    return db.runTransaction(async tx => {
      const event = await value(eventDoc(eventId),tx);
      requireValue(event && !expiredEvent(event), "This event has ended.", 409);
      const lock = doc("bookingLocks",actor.id);
      await tx.get(lock);
      const records = list(await tx.get(query("regs","eventId",eventId)));
      const current = records.find(r => r.userId === actor.id && ["registered","waitlist"].includes(r.status));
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
      const records = list(await tx.get(query("regs","eventId",eventId)));
      const club = event.clubId && await value(doc("clubs",event.clubId),tx);
      const promoted = club?.archived ? [] : await promote(tx,event,records);
      const count = occupied(records) + promoted.length;
      if (count !== event.registeredCount) tx.update(ref,{registeredCount:count});
      applyPromotions(tx,event,promoted);
    });
  }

  async function positions({eventIds}, actor){
    authenticated(actor);
    requireValue(Array.isArray(eventIds) && eventIds.length <= 50 && eventIds.every(validId), "Invalid waitlist request.");
    return Object.fromEntries(await Promise.all([...new Set(eventIds)].map(async id => {
      const records = list(await query("regs","eventId",id).get());
      return [id,waiters(records).findIndex(record => record.userId === actor.id)+1];
    })));
  }
  async function myEvents(_,actor){
    authenticated(actor);
    const records = list(await query("regs","userId",actor.id).get()).filter(r => r.status !== "cancelled");
    const events = await Promise.all([...new Set(records.map(r => r.eventId))].map(id => value(eventDoc(id))));
    return events.filter(Boolean);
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
    const at = new Date().toISOString(), registrations = await query("regs","eventId",event.id).get();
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
  const operations = {createClub,archiveClub,creditClubHours,createLink,createCoordinatorInvite,revokeLink,acceptCoordinator,eventPreview,register,cancel,positions,myEvents,deleteEvent,
    ...discussionActions({db,doc,query,list,value,member,profile,isManager,orgManager,managesEvent,fullAccount,eventDoc})};
  return {reconcile,cleanEvent,notifyEventChanges, async request(req,res){
    res.set("Cache-Control","no-store");
    try {
      requireValue(req.method === "POST","Use POST for this request.",405);
      const action = req.path.replace(/^\/+|\/+$/g,"");
      requireValue(Object.hasOwn(operations,action),"Unknown action.",404);
      requireValue(req.body && typeof req.body === "object" && !Array.isArray(req.body),"Invalid request.");
      const actor = action === "eventPreview" ? null : await actorFor(req);
      res.json(await operations[action](req.body,actor));
    } catch (err){
      if (!err.status) console.error("VolunteerHub workspace request failed",err.code || err.name);
      res.status(err.status || 503).json({error:err.status ? err.message : "VolunteerHub could not complete that request. Try again."});
    }
  }};
}

module.exports = {workspace,validId,validUid,requireValue,text,day,plusDays,managerRoles};
