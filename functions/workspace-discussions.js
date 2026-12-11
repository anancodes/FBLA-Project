"use strict";

const {createHash} = require("node:crypto");
const {day, plusDays, validId, validUid, requireValue, text} = require("./workspace");
const threadId = (kind, id, pair) => createHash("sha256").update(JSON.stringify([kind,id,pair])).digest("hex");
const eligibleRegistration = r => ["registered","attended","no-show"].includes(r.status);

function discussionActions({db,doc,query,list,value,member,profile,isManager,managesEvent,fullAccount,eventDoc}){
  async function context(kind,id,tx){
    requireValue(validId(id) && ["club","event"].includes(kind), "Choose a club or an event.");
    const item = await value(kind === "club" ? doc("clubs",id) : eventDoc(id),tx);
    requireValue(item,"This discussion is unavailable.",404);
    return item;
  }
  function confirmed(user, id, tx){
    const registrations = query("regs","userId",user).where("eventId","==",id);
    return (tx ? tx.get(registrations) : registrations.get()).then(s => s.docs.some(d => eligibleRegistration(d.data())));
  }
  async function hosts(event,actor,tx){
    if (!event.clubId) return event.postedBy === actor.id && await managesEvent(event,actor,tx);
    const club = await value(doc("clubs",event.clubId),tx);
    return club && !club.archived && await isManager(club,actor,tx);
  }
  async function allowed(kind,item,sender,recipient,tx){
    if (kind === "club") return !item.archived && !!await member(item.id,sender.id,tx) && !!await member(item.id,recipient.id,tx);
    if (plusDays(item.date,7) < day()) return false;
    return (await hosts(item,recipient,tx) && await confirmed(sender.id,item.id,tx)) ||
      (await hosts(item,sender,tx) && await confirmed(recipient.id,item.id,tx));
  }
  const describe = (kind,item) => kind === "club" ? item.name : item.title;
  const publicTarget = (person,kind,item) => ({id:person.id,name:person.name,kind,scopeId:item.id,scope:describe(kind,item)});

  async function discussionTargets(_,actor){
    fullAccount(actor);
    const result = [];
    const own = list(await query("memberships","userId",actor.id).get());
    const memberships = await Promise.all(own.map(async m => {
      const club = await value(doc("clubs",m.clubId));
      const people = club && !club.archived ? list(await query("memberships","clubId",m.clubId).get()) : [];
      return {club,people};
    }));
    for (const {club,people} of memberships){
      for (const person of people){
        if (person.userId === actor.id || !person.email) continue;
        result.push(publicTarget({id:person.userId,name:person.name},"club",club));
      }
    }
    const regs = list(await query("regs","userId",actor.id).get()).filter(eligibleRegistration);
    const joined = await Promise.all(regs.map(r => value(eventDoc(r.eventId))));
    const authored = list(await query("events","postedBy",actor.id).get());
    const clubEvents = await Promise.all(memberships.filter(({club})=>club && !club.archived)
      .map(async ({club})=>await isManager(club,actor) ? list(await query("events","clubId",club.id).get()) : []));
    const organized = [...new Map([...authored,...clubEvents.flat()].map(e=>[e.id,e])).values()];
    for (const item of joined.filter(e => e && e.postedBy !== actor.id && plusDays(e.date,7) >= day())){
      const host = await profile(item.postedBy);
      const organizers = item.clubId ? list(await query("memberships","clubId",item.clubId).get())
        .filter(m => ["adviser","officer"].includes(m.role) && m.userId !== actor.id && m.email)
        .map(m => ({id:m.userId,name:m.name})) : host && !host.guest && await hosts(item,host) ? [{...host,id:item.postedBy}] : [];
      for (const organizer of organizers) result.push(publicTarget(organizer,"event",item));
    }
    for (const item of organized.filter(e => plusDays(e.date,7) >= day())){
      if (!await hosts(item,actor)) continue;
      const participants = list(await query("regs","eventId",item.id).get()).filter(eligibleRegistration);
      for (const r of participants.filter(r => r.userId !== actor.id && !r.guestEmail)){
        const who = await profile(r.userId);
        if (who && !who.guest) result.push(publicTarget({...who,id:r.userId},"event",item));
      }
    }
    const broadcasts = [];
    for (const {club} of memberships){
      if (club && !club.archived && await isManager(club,actor)) broadcasts.push({kind:"club",id:club.id,title:club.name});
    }
    for (const event of organized.filter(e => plusDays(e.date,7) >= day())){
      if (await hosts(event,actor)) broadcasts.push({kind:"event",id:event.id,title:event.title});
    }
    return {targets:result,broadcasts};
  }
  async function canRead(thread,actor){
    return thread?.participants.includes(actor.id) &&
      (thread.kind !== "club" || !!await member(thread.scopeId,actor.id));
  }
  async function discussionList(_,actor){
    fullAccount(actor);
    const snapshots = await db.collection("discussionThreads").where("participants","array-contains",actor.id).get();
    const threads = list(snapshots);
    const clubs = new Map(await Promise.all([...new Set(threads.filter(t=>t.kind==="club").map(t=>t.scopeId))]
      .map(async id => [id,!!await member(id,actor.id)])));
    return threads.filter(t=>t.kind!=="club" || clubs.get(t.scopeId))
      .sort((a,b)=>b.at.localeCompare(a.at))
      .map(({ref,...thread})=>thread);
  }
  async function discussionMessages({id},actor){
    fullAccount(actor);
    requireValue(typeof id === "string" && /^[a-f0-9]{64}$/.test(id),"Choose a discussion.");
    const ref = doc("discussionThreads",id), thread = await value(ref);
    requireValue(await canRead(thread,actor),"This discussion is unavailable.",404);
    const messages = (await ref.collection("messages").orderBy("at","desc").limit(100).get()).docs.map(m=>m.data()).reverse();
    const peer = await profile(thread.participants.find(uid=>uid!==actor.id));
    const scope = await value(thread.kind==="club" ? doc("clubs",thread.scopeId) : eventDoc(thread.scopeId));
    const canReply = !!(scope && peer && !peer.guest && await allowed(thread.kind,scope,actor,peer));
    return {messages,canReply};
  }
  async function post(kind,id,to,body,requestId,actor,announcement){
    return db.runTransaction(async tx=>{
      const item = await context(kind,id,tx);
      const peer = await profile(to,tx);
      if (!peer || peer.guest || !await allowed(kind,item,actor,{...peer,id:to},tx)) return null;
      if (announcement && !(kind==="club" ? await isManager(item,actor,tx) : await hosts(item,actor,tx))) return null;
      const participants = [actor.id,to].sort(), key = threadId(kind,id,participants);
      const thread = doc("discussionThreads",key), message = thread.collection("messages").doc(actor.id+"_"+requestId);
      if ((await tx.get(message)).exists) return key;
      const at = new Date().toISOString();
      tx.set(thread,{id:key,kind,scopeId:id,scope:describe(kind,item),participants,names:{[actor.id]:actor.name,[to]:peer.name},last:body,at});
      tx.create(message,{id:message.id,from:actor.id,body,at,announcement});
      return key;
    });
  }
  async function discussionRecipients({kind,scopeId},actor){
    fullAccount(actor);
    const item = await context(kind,scopeId);
    requireValue(kind==="club" ? !item.archived && await isManager(item,actor) && !!await member(scopeId,actor.id)
      : plusDays(item.date,7) >= day() && await hosts(item,actor),"You cannot send to this audience.",403);
    const ids = kind==="club" ? list(await query("memberships","clubId",scopeId).get()).filter(m=>m.email).map(m=>m.userId) :
      list(await query("regs","eventId",scopeId).get()).filter(r=>eligibleRegistration(r) && !r.guestEmail).map(r=>r.userId);
    const others = [...new Set(ids.filter(id=>id!==actor.id))];
    const accounts = await Promise.all(others.map(uid=>profile(uid)));
    return accounts.flatMap((p,i)=> p && !p.guest ? [{id:others[i],name:p.name}] : []);
  }
  async function clubAnnouncementList(_,actor){
    fullAccount(actor);
    const memberships = list(await query("memberships","userId",actor.id).get());
    const updates = await Promise.all(memberships.map(async membership => {
      const feed = await doc("clubs",membership.clubId).collection("announcements").orderBy("at","desc").limit(25).get();
      return feed.docs.map(item => item.data());
    }));
    return updates.flat().sort((a,b) => b.at.localeCompare(a.at)).slice(0,50);
  }

  async function postClubAnnouncement({clubId,body,requestId},actor){
    fullAccount(actor);
    requireValue(typeof requestId === "string" && /^[0-9a-f-]{36}$/.test(requestId),"Invalid send request.");
    const message = text(body,1,2000,"Enter a message from 1 to 2,000 characters.",true);
    requireValue(validId(clubId),"Choose a club.");
    const id = actor.id + "_" + requestId;
    const ref = doc("clubs",clubId).collection("announcements").doc(id);
    return db.runTransaction(async tx => {
      const club = await context("club",clubId,tx);
      requireValue(!club.archived && await isManager(club,actor,tx) && await member(clubId,actor.id,tx),
        "Only club coordinators can post a club announcement.",403);
      const previous = await value(ref,tx);
      requireValue(!previous || previous.body === message,"This announcement already exists.",409);
      if (!previous) tx.create(ref,{id,clubId,clubName:club.name,from:actor.name,body:message,at:new Date().toISOString()});
      return {id};
    });
  }

  async function discussionSend({kind,scopeId,to,body,requestId,audience},actor){
    fullAccount(actor);
    const message = text(body,1,2000,"Enter a message from 1 to 2,000 characters.",true);
    requireValue(typeof requestId === "string" && /^[0-9a-f-]{36}$/.test(requestId),"Invalid send request.");
    if (audience == null){
      requireValue(validUid(to) && to !== actor.id,"Choose a recipient.");
      const id = await post(kind,scopeId,to,message,requestId,actor,false);
      requireValue(id,"You no longer share a discussion with this person.",403);
      return {id,sent:1};
    }
    const eligible = (await discussionRecipients({kind,scopeId},actor)).map(person=>person.id);
    requireValue(audience === "all" || Array.isArray(audience) && audience.every(validUid),"Choose who to send this to.");
    const selected = audience === "all" ? eligible : [...new Set(audience)].filter(uid=>eligible.includes(uid));
    requireValue(selected.length,"There are no eligible recipients.");
    let sent = 0;
    for (let i=0;i<selected.length;i+=25){
      const sentBatch = await Promise.all(selected.slice(i,i+25).map(uid=>post(kind,scopeId,uid,message,requestId,actor,true)));
      sent += sentBatch.filter(Boolean).length;
    }
    return {sent};
  }
  return {discussionTargets,discussionList,discussionMessages,discussionRecipients,discussionSend,clubAnnouncementList,postClubAnnouncement};
}

module.exports = {discussionActions};
