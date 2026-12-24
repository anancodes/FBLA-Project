"use strict";
const test = require("node:test");
const {initializeTestEnvironment,assertFails,assertSucceeds} = require("@firebase/rules-unit-testing");
const {doc,setDoc} = require("firebase/firestore");
const {ref,uploadBytes,getMetadata,deleteObject,listAll} = require("firebase/storage");
const host = "127.0.0.1";
const projectId = "demo-volunteerhub";

test("only the active club owner can upload a small WebP logo, with private reads scoped to the club",async t=>{
  const env = await initializeTestEnvironment({projectId,firestore:{host,port:8875},storage:{host,port:9199}});
  t.after(()=>env.cleanup());
  const clubId = "813", path = "clubs/"+clubId+"/logo.webp";
  const seed = archived => env.withSecurityRulesDisabled(async ctx=>{
    const db = ctx.firestore();
    await setDoc(doc(db,"clubs",clubId),{createdBy:"owner",archived,visibility:"private"});
    await setDoc(doc(db,"memberships",clubId+"_member"),{role:"member"});
  });
  await seed(false);
  const logo = (uid,verified=true,file=path)=>ref(env.authenticatedContext(uid,{email_verified:verified}).storage(),file);
  const write = (dest,size=32,contentType="image/webp")=>uploadBytes(dest,new Uint8Array(size),{contentType});
  await assertFails(write(logo("owner",false)));
  await assertFails(write(logo("member")));
  await assertFails(write(logo("owner",true,"clubs/813/other.webp")));
  await assertFails(write(logo("owner"),262145));
  await assertFails(write(logo("owner"),30,"text/html"));
  await assertSucceeds(write(logo("owner")));
  await assertFails(getMetadata(ref(env.unauthenticatedContext().storage(),path)));
  await assertFails(getMetadata(logo("outsider")));
  await assertSucceeds(getMetadata(logo("member")));
  await assertFails(listAll(logo("owner",true,"clubs/813")));
  await assertFails(deleteObject(logo("member")));
  await seed(true);
  await assertFails(write(logo("owner")));
  await assertFails(getMetadata(logo("member")));
  await assertSucceeds(deleteObject(logo("owner")));
});
