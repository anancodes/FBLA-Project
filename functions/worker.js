"use strict";

const {createHash} = require("node:crypto");
const Pace = require("../volunteerhub-web/vh-web/js/pace.js");
const {checkMember} = require("./delivery");
const records = snap => snap.docs.map(d => d.data());
function batches(list, size){
  const parts = [];
  for (let i = 0; i < list.length; i += size) parts.push(list.slice(i, i + size));
  return parts;
}
function firestoreLedger(db){
  return {change(key, change){
    const ref = db.collection("hourAlertLedger").doc(key);
    return db.runTransaction(async tx => {
      const old = await tx.get(ref), next = change(old.data());
      if (next.write) tx.set(ref, next.write);
      else if (next.write === null && old.exists) tx.delete(ref);
      return next.result;
    });
  }};
}

async function runChecks({db, auth, mailbox, sender, site, date = Pace.today()}){
  const counts = {checked:0, sent:0, review:0, missingRecipient:0, failed:0, busy:0};
  const ledger = firestoreLedger(db);
  let remaining=3500;
  const read=async query=>{
    const rows=[];
    let anchor;
    for(;;){
      if(remaining<100) throw new Error("Daily alert scan budget reached");
      const page=await (anchor?query.startAfter(anchor):query).limit(100).get();
      remaining-=Math.max(1,page.size);
      rows.push(...records(page));
      if(page.size<100) return rows;
      anchor=page.docs.at(-1);
    }
  };
  const clubs = await read(db.collection("clubs").where("req.emailAlerts", "==", true));
  for (const club of clubs){
    if (club.archived || club.visibility === "public" || !club.req || date < club.req.start || date > club.req.end) continue;
    const forClub = coll => read(db.collection(coll).where("clubId", "==", club.id));
    const [members, events, logs] = await Promise.all([forClub("memberships"), forClub("events"), forClub("hourLogs")]);
    const eventIds = events.filter(e => e.date >= club.req.start && e.date <= date).map(e => e.id);
    const regs = [];
    for (const ids of batches(eventIds, 30)){
      regs.push(...await read(db.collection("regs").where("eventId", "in", ids)));
    }
    const totals = Pace.totals(club, events, regs, logs, date);
    const owner = members.find(m => m.userId === club.createdBy);
    const volunteers = members.filter(m => ["member", "officer"].includes(m.role));
    // Use verified sign-in addresses. Free-form contacts on individual hour
    // logs supervise a particular shift and do not receive the student's term record.
    const addresses = new Map();
    const uids = [...new Set([club.createdBy, ...volunteers.map(m => m.userId)])];
    for (const ids of batches(uids, 100)){
      const result = await auth.getUsers(ids.map(uid => ({uid})));
      for (const user of result.users) if (user.emailVerified && !user.disabled) addresses.set(user.uid, user.email);
    }
    for (const member of volunteers){
      if(counts.checked>=250 || counts.sent>=50) throw new Error("Daily mail budget reached");
      const hours = totals.get(member.userId), earned = hours ? hours.eventHours + hours.approved : 0;
      const pace = Pace.progress(club.req, earned, date);
      const key = createHash("sha256").update(JSON.stringify([club.id, member.userId, club.req.start, club.req.end])).digest("hex");
      counts.checked++;
      try {
        const result = await checkMember({ledger, key, behind:pace.behind, mailbox,
          context:{clubId:club.id, userId:member.userId, termStart:club.req.start, termEnd:club.req.end}, makeMessage:() => {
          const volunteer = addresses.get(member.userId), supervisor = owner && addresses.get(owner.userId);
          return volunteer && supervisor ? {sender, volunteer, supervisor, ...Pace.message(club, member.name, earned, pace, site)} : null;
        }});
        if (Object.hasOwn(counts, result)) counts[result]++;
      } catch { counts.failed++; } // Keep unrelated clubs and members moving; the scheduler retries after the run.
    }
  }
  return counts;
}
module.exports = {runChecks, firestoreLedger};
