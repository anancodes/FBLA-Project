"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fromFunctions = require("node:module").createRequire(require.resolve("../functions/package.json"));
const {initializeApp,deleteApp} = fromFunctions("firebase-admin/app");
const {getAuth} = fromFunctions("firebase-admin/auth");
const {getFirestore} = fromFunctions("firebase-admin/firestore");

const projectId = "demo-volunteerhub";
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8875";
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= "127.0.0.1:9099";
if (![process.env.FIRESTORE_EMULATOR_HOST,process.env.FIREBASE_AUTH_EMULATOR_HOST].every(host=>/^(127\.0\.0\.1|localhost):\d+$/.test(host))){
  throw new Error("Workspace tests require local emulators.");
}
const app = initializeApp({projectId});
const db = getFirestore(app), auth = getAuth(app), prefix = `ws${Date.now()}`;
const endpoint = "http://127.0.0.1:5001/" + projectId + "/us-central1/volunteerWorkspace";
const id = Date.now()*100;
const date = new Date(Date.now()+2*86400000).toISOString().slice(0,10);
const event = (eventId,postedBy,clubId=null,slots=1) => ({
  id:eventId,postedBy,clubId,slots,title:"Food pantry service",date,start:"09:00",end:"11:00",location:"Town hall",desc:"Pack food boxes."
});
const actor = {};
async function call(action,data = {},name){
  const headers = {"Content-Type":"application/json"};
  if (name) headers.Authorization = "Bearer " + actor[name].token;
  const res = await fetch(endpoint+"/"+action,{method:"POST",headers,body:JSON.stringify(data)});
  return {status:res.status,body:await res.json()};
}
async function ok(action,data,name){
  const result = await call(action,data,name);
  assert.equal(result.status,200,JSON.stringify(result.body));
  return result.body;
}
test.before(async()=>{
  for (const name of ["host","student","classmate","other"]){
    const uid=prefix+name, email=uid+"@example.org", password="password-for-test-only";
    await auth.createUser({uid,email,password,emailVerified:true});
    await db.doc("users/"+uid).set({id:uid,name,email,phone:"",skills:[],availability:[],verified:name==="host",organizer:name==="host",waiverAt:new Date().toISOString()});
    const res = await fetch("http://"+process.env.FIREBASE_AUTH_EMULATOR_HOST+"/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test",
      {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password,returnSecureToken:true})});
    assert.equal(res.status,200);
    actor[name]={uid,email,token:(await res.json()).idToken};
  }
});
test.after(()=>deleteApp(app));

test("club creation serializes the five-club quota and archiving releases a slot", async()=>{
  const requests = Array.from({length:6},(_,n)=>({id:id+n,short:"WS",name:"Service Club "+n,contact:"office@example.org",
    about:"Students who help their community every week.",visibility:"private"}));
  const result = await Promise.all(requests.map(input=>call("createClub",input,"student")));
  assert.deepEqual(result.map(r=>r.status).sort(),[200,200,200,200,200,409]);
  assert.equal((await db.collection("memberships").where("userId","==",actor.student.uid).get()).size,5);
  const accepted = result.findIndex(r=>r.status===200), rejected = result.findIndex(r=>r.status===409);
  assert.equal((await db.doc("clubs/"+requests[accepted].id).get()).get("contact"),"office@example.org");
  await ok("archiveClub",{clubId:requests[accepted].id,archived:true},"student");
  await ok("createClub",requests[rejected],"student");
  assert.equal((await call("archiveClub",{clubId:requests[accepted].id,archived:false},"student")).status,409);
});

test("private event links are scoped, contact-only and revocable", async()=>{
  const clubId=id+11, eventId=id+12;
  await ok("createClub",{id:clubId,short:"QR",name:"Food team",contact:"pantry@example.org",
    about:"Students volunteer at the local pantry.",visibility:"private"},"host");
  await db.doc("events/"+eventId).set(event(eventId,actor.host.uid,clubId));
  assert.equal((await call("register",{eventId},"other")).status,403);
  const {code} = await ok("createLink",{eventId},"host");
  assert.equal((await ok("eventPreview",{code})).event.id,eventId);
  const input={code,name:"Guest Reader",email:"guest@example.org",comments:"Arriving by bus.",waiver:true};
  assert.equal((await call("register",{...input,email:"wrong"})).status,400);
  assert.equal((await ok("register",input)).status,"registered");
  assert.equal((await ok("register",input)).status,"registered");
  const records = await db.collection("regs").where("eventId","==",eventId).get();
  assert.equal(records.size,1);
  assert.equal(records.docs[0].get("comments"),"Arriving by bus.");
  assert.equal(records.docs[0].get("guestEmail"),input.email);
  assert.equal((await db.collection("memberships").where("clubId","==",clubId).get()).size,1);
  await ok("revokeLink",{code},"host");
  assert.equal((await call("eventPreview",{code})).status,404);
});

test("two simultaneous sign-ups reserve one seat, and cancellation promotes the waitlist", async()=>{
  const eventId=id+21;
  await db.doc("events/"+eventId).set(event(eventId,actor.host.uid));
  const names=["student","classmate"];
  const results=await Promise.all(names.map(name=>ok("register",{eventId,comments:"Need parking information"},name)));
  const reserved=results.findIndex(r=>r.status==="registered");
  assert.notEqual(reserved,-1);
  const first=names[reserved], second=names[1-reserved];
  assert.deepEqual(results[1-reserved],{status:"waitlist",position:1});
  await ok("cancel",{eventId},first);
  assert.equal((await db.doc("regs/"+eventId+"_"+actor[second].uid).get()).get("status"),"registered");
  assert.equal((await db.doc("events/"+eventId).get()).get("registeredCount"),1);
  assert.equal((await db.doc("notices/spot-"+eventId+"_"+actor[second].uid).get()).exists,true);
});

test("coordinator invite and one-to-one messages respect club membership", async()=>{
  const clubId=id+31;
  await ok("createClub",{id:clubId,short:"DM",name:"Service club",contact:"service@example.org",
    about:"A school club for organizing local service.",visibility:"private"},"host");
  const {code} = await ok("createLink",{clubId,address:actor.student.email},"host");
  assert.equal((await call("acceptCoordinator",{code},"other")).status,403);
  await ok("acceptCoordinator",{code},"student");
  assert.equal((await db.doc("memberships/"+clubId+"_"+actor.student.uid).get()).get("role"),"officer");
  const send={kind:"club",scopeId:clubId,to:actor.other.uid,body:"Roster due Friday.",requestId:crypto.randomUUID()};
  assert.equal((await call("discussionSend",send,"host")).status,403);
  const announcement={...send,to:null,audience:[actor.student.uid]};
  assert.equal((await ok("discussionSend",announcement,"host")).sent,1);
  assert.equal((await ok("discussionSend",announcement,"host")).sent,1);
  const [thread] = await ok("discussionList",{},"student");
  assert.deepEqual(thread.participants,[actor.host.uid,actor.student.uid].sort());
  assert.equal((await ok("discussionMessages",{id:thread.id},"student")).messages.length,1);
  assert.equal((await call("discussionMessages",{id:thread.id},"other")).status,404);
  await db.doc("memberships/"+clubId+"_"+actor.student.uid).delete();
  assert.deepEqual(await ok("discussionList",{},"student"),[]);
  assert.equal((await call("discussionMessages",{id:thread.id},"student")).status,404);
});

test("deleting an event cleans up its roster and leaves a cancellation notice", async()=>{
  const eventId=id+41, who=actor.other.uid;
  await db.doc("events/"+eventId).set(event(eventId,actor.host.uid));
  await ok("register",{eventId},"other");
  assert.equal((await call("deleteEvent",{eventId},"other")).status,403);
  await ok("deleteEvent",{eventId},"host");
  await ok("deleteEvent",{eventId},"host");
  assert.equal((await db.doc("events/"+eventId).get()).exists,false);
  const booking = db.doc("regs/"+eventId+"_"+who), notice=db.doc("notices/cancelled-"+eventId+"_"+who);
  const expires = Date.now()+10000;
  while ((await booking.get()).exists && Date.now()<expires) await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal((await booking.get()).exists,false);
  assert.match((await notice.get()).get("text"),/organizer cancelled/);
});
