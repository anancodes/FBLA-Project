"use strict";

const {createHash, randomBytes} = require("node:crypto");
const {getAuth} = require("firebase-admin/auth");
const {consume} = require("./limits");
const {OAuth2Client} = require("google-auth-library");
const {gmailMailbox} = require("./delivery");
const {runChecks} = require("./worker");
module.exports=function connector({db,site,secret,check:protectedRequest}){
const {GMAIL_CLIENT_ID:clientId,GMAIL_CLIENT_SECRET:clientSecret}=process.env;
const gmailScope = "https://www.googleapis.com/auth/gmail.compose";
const credentials = db.doc("mailPrivate/gmail");
const attempt = db.doc("mailPrivate/consent");
const lastCheck = db.doc("mailPrivate/lastCheck");
const digest = str => createHash("sha256").update(str).digest("hex");
const errorWith = status => Object.assign(new Error("Connector request failed"), {status});
const oauth = () => new OAuth2Client(clientId, clientSecret,
  site+"api/gmail");

async function admin(uid){
  const user = await db.doc("users/" + uid).get();
  if (user.data()?.admin !== true) throw errorWith(403);
}
async function adminFromRequest(req){
  const bearer = (req.get("authorization") || "").match(/^Bearer (\S+)$/);
  if (!bearer) throw errorWith(401);
  let token;
  try { token = await getAuth().verifyIdToken(bearer[1], true); }
  catch { throw errorWith(401); }
  if (!token.email_verified) throw errorWith(403);
  await admin(token.uid);
  return token.uid;
}
async function startConsent(uid){
  const state = randomBytes(32).toString("hex");
  await db.runTransaction(async tx=>{
    if(!(await tx.get(db.doc("users/"+uid))).get("admin")) throw errorWith(403);
    tx.set(attempt,{hash:digest(state), uid, expires:Date.now() + 600000, used:false});
  });
  return oauth().generateAuthUrl({access_type:"offline", prompt:"consent select_account",
    scope:["openid", "email", gmailScope], state});
}
async function completeConsent(code, state){
  if (typeof code !== "string" || typeof state !== "string" || !/^[a-f0-9]{64}$/.test(state)) throw errorWith(400);
  const hash = digest(state);
  const uid = await db.runTransaction(async tx => {
    const current = (await tx.get(attempt)).data();
    if (!current || current.used || current.expires < Date.now() || current.hash !== hash) throw errorWith(400);
    tx.update(attempt, {used:true});
    return current.uid;
  });
  await admin(uid);
  const client = oauth(), {tokens} = await client.getToken(code);
  if (!tokens.refresh_token || !tokens.id_token || !tokens.scope?.split(" ").includes(gmailScope)) throw errorWith(400);
  const ticket = await client.verifyIdToken({idToken:tokens.id_token, audience:clientId});
  const account = ticket.getPayload();
  if (!account?.email_verified || !account.email || !account.sub) throw errorWith(400);
  // A disconnect or a new consent attempt invalidates an in-flight callback.
  await db.runTransaction(async tx => {
    const current = (await tx.get(attempt)).data();
    const profile = (await tx.get(db.doc("users/" + uid))).data();
    if (current?.hash !== hash || profile?.admin !== true) throw errorWith(403);
    tx.set(credentials, {mailbox:account.sub, sender:account.email, refresh:tokens.refresh_token, version:hash});
    tx.delete(attempt);
  });
}

async function gmail(req,res){
  res.set({"Cache-Control":"no-store", "Referrer-Policy":"no-referrer", "X-Content-Type-Options":"nosniff"});
  const url = new URL(site), path = req.path.replace(/\/$/, "");
  if (req.method === "GET" && path === "/callback"){
    let result = "connected";
    try {
      if (req.query.error) result = "cancelled";
      else await completeConsent(req.query.code, req.query.state);
    } catch { result = "failed"; }
    url.searchParams.set("gmail", result);
    url.hash = "hour-alerts";
    return res.redirect(303, url.href);
  }
  if(!req.get("origin")) throw errorWith(403);
  if (!await protectedRequest(req,res)) return;
  if(Object.keys(req.body).length) throw errorWith(400);
  if (!["/connect","/status","/disconnect"].includes(path)) return res.sendStatus(404);
  try {
    const uid = await adminFromRequest(req);
    await consume(db,{ip:req.ip,uid,action:"gmail",data:{},secret});
    if(!clientId || !clientSecret){
      if(path === "/status") return res.json({connected:false,configured:false});
      return res.status(503).json({error:"Mailbox setup is incomplete."});
    }
    if (path === "/connect") return res.json({url:await startConsent(uid)});
    if (path === "/status"){
      const [account, last] = await Promise.all([credentials.get(), lastCheck.get()]);
      return res.json({connected:account.exists, sender:account.get("sender") || null, last:last.data() || null});
    }
    if (path === "/disconnect"){
      const refresh = await db.runTransaction(async tx => {
        if(!(await tx.get(db.doc("users/"+uid))).get("admin")) throw errorWith(403);
        const current = await tx.get(credentials);
        tx.delete(credentials); tx.delete(attempt);
        return current.get("refresh");
      });
      if (refresh) await oauth().revokeToken(refresh).catch(() => {});
      return res.json({connected:false});
    }
    return res.sendStatus(404);
  } catch (err){ return res.status([400,401,403,429].includes(err.status) ? err.status : 503).json({error:"Gmail connector unavailable"}); }
}

async function daily(){
  if(!clientId || !clientSecret) return;
  const account = (await credentials.get()).data();
  if (!account) return;
  const at = new Date().toISOString();
  try {
    const client = oauth();
    client.setCredentials({refresh_token:account.refresh});
    const {token} = await client.getAccessToken();
    const mailbox = gmailMailbox(account.mailbox, token);
    // Confirm the sending account still has permission immediately before each send.
    const sendDraft = mailbox.sendDraft;
    mailbox.sendDraft = async id => {
      if ((await credentials.get()).get("version") !== account.version) throw errorWith(403);
      return sendDraft(id);
    };
    const results = await runChecks({db, auth:getAuth(), mailbox, sender:account.sender, site:site});
    await lastCheck.set({at, ...results});
    if (results.failed || results.busy) throw errorWith(503);
  } catch (err){
    if (err.status !== 503) await lastCheck.set({at, error:"Check failed. Check the Gmail connection and job logs."});
    throw new Error("Hour alert check requires a retry");
  }
}
return {gmail,daily};
};
