"use strict";

const {initializeApp} = require("firebase-admin/app");
const {getFirestore} = require("firebase-admin/firestore");

const [projectId, mode] = process.argv.slice(2);
if (!projectId || !/^[a-z][a-z0-9-]{3,62}$/.test(projectId) || (mode && mode !== "--apply")){
  console.error("Usage: node functions/migrate-workspace.js PROJECT_ID [--apply]");
  process.exit(1);
}
initializeApp({projectId});
const db = getFirestore();

async function migrate(){
  const [users,clubs,events,regs] = await Promise.all(["users","clubs","events","regs"].map(name => db.collection(name).get()));
  const holdsSpot = new Set(["registered","attended","no-show"]), counts = new Map();
  for (const reg of regs.docs){
    if (!holdsSpot.has(reg.get("status"))) continue;
    const event = reg.get("eventId");
    counts.set(event, (counts.get(event) || 0) + 1);
  }
  const updates = new Map();
  function record(snapshot,fields){
    const changed = Object.fromEntries(Object.entries(fields).filter(([key,value])=>snapshot.get(key)!==value));
    if (Object.keys(changed).length) updates.set(snapshot.ref,changed);
  }
  for (const user of users.docs) if (user.get("role")==="coordinator") record(user,{organizer:true});
  for (const club of clubs.docs) if (club.get("visibility")===undefined) record(club,{visibility:"private"});
  for (const event of events.docs) record(event,{clubId:event.get("clubId") ?? null,registeredCount:counts.get(event.get("id")) || 0});
  console.log(`${projectId}: ${mode ? "applying" : "dry run for"} ${updates.size} profile, club, and event updates.`);
  if (mode){
    const writer = db.bulkWriter();
    const writes = [...updates].map(([ref,fields]) => writer.update(ref,fields));
    await Promise.all([...writes,writer.close()]);
  }
}

migrate().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
