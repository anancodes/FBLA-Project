/*
 * store.js
 * The app's data layer. Holds `state` (users, events, registrations, announcements,
 * notices, preferences). In demo mode it saves/loads everything with localStorage; in
 * live mode only this device's preferences are saved here (the rest lives in Firebase,
 * see db.js and cloud.js). Also keeps
 * temporary screen state in `ui`, and provides query helpers such as spotsLeft(),
 * userStats(), and the waitlist logic.
 *
 * Registration statuses:
 *   registered -> signed up for an upcoming shift
 *   waitlist   -> event was full; waiting in line for a spot (order = registration id)
 *   attended   -> checked in by a coordinator; hours are credited
 *   no-show    -> signed up but did not come
 *   cancelled  -> the volunteer cancelled
 */
"use strict";

const DATA_VERSION = 8;   // bump this when the data shape changes so old saved data is replaced

// Only the separately generated offline file and the loopback test fixture opt into local accounts.
const OFFLINE_WORKBOOK = window.VH_OFFLINE_WORKBOOK === true &&
  (location.protocol === "file:" || ["localhost","127.0.0.1"].includes(location.hostname));

function emptyWorkspace(org){
  return {v:DATA_VERSION, org:Object.assign({name:"Your Organization", zip:DEFAULT_HOME_ZIP, about:""}, org || {}),
    users:[], events:[], regs:[], announcements:[], notices:[], concerns:[], clubs:[], memberships:[], hourLogs:[], clubCodes:{}, invites:[],
    session:{userId:null}, prefs:loadPrefs()};
}

function load(){
  try {
    const raw = localStorage.getItem(KEY);
    if (raw){ const d = JSON.parse(raw); if (d && d.v === DATA_VERSION) return d; }
  } catch(e){}
  return null;
}
// Preferences (text size, contrast, theme) belong to this device in both modes.
function loadPrefs(){ try { return Object.assign({font:16, hc:false, theme:"auto"}, JSON.parse(localStorage.getItem(KEY + "-prefs") || "{}")); } catch(e){ return {font:16, hc:false, theme:"auto"}; } }
function save(){
  try {
    localStorage.setItem(KEY + "-prefs", JSON.stringify(state.prefs));
    if (ui.demo) localStorage.setItem(DEMO_KEY, JSON.stringify(state));   // sample workspace only
    else if (OFFLINE_WORKBOOK && !Cloud.enabled) localStorage.setItem(KEY, JSON.stringify(state));   // demo data only
  } catch(e){}
}
// The public demo keeps its own copy of the sample records, separate from any account.
const DEMO_KEY = KEY + "-sample";
function demoWorkspace(){
  let sample;
  try { sample = JSON.parse(localStorage.getItem(DEMO_KEY) || "null"); } catch(e){}
  if (sample?.v !== DATA_VERSION) sample = seed();
  // Upgrade saved public demos once. Never recreate deleted clubs or reset attendance.
  if (!sample.ownerDemo){
    const nhs = sample.clubs.find(c => c.id === 2 && c.createdBy === 1);
    const membership = (club,uid) => sample.memberships.find(m => m.clubId === club && m.userId === uid);
    const maya = membership(2,2), jordan = membership(2,1), hosa = membership(1,2);
    if (hosa?.role === "member") hosa.role = "officer";
    if (nhs && maya && jordan){
      nhs.createdBy = 2;
      maya.role = "owner";
      jordan.role = "officer";
      const shift = sample.events.find(e => e.clubId === 2 && e.title === "After-School Homework Help");
      if (shift){
        const eventId = nid(sample.events);
        sample.events.push({...shift,id:eventId,date:TODAY,postedAt:TODAY,updatedAt:TODAY,postedBy:2});
        for (const userId of [4,5,8].filter(uid => membership(2,uid))){
          sample.regs.push({id:nid(sample.regs),eventId,userId,status:"registered",hours:0});
        }
      }
    }
    sample.ownerDemo = true;
  }
  sample.prefs = loadPrefs();
  return sample;
}
function offlineState(){
  const cached = load();
  if (cached){ cached.prefs = loadPrefs(); return cached; }
  const sample = seed();
  sample.users.forEach(user => {
    const hash = hashPassword("demo1234");
    user.passSalt = hash.salt; user.passHash = hash.hash;
  });
  sample.prefs = loadPrefs();
  return sample;
}
let state = OFFLINE_WORKBOOK ? offlineState() : emptyWorkspace();

// Temporary screen state (filters, open tabs, calendar month). Not saved.
const ui = {
  view:"dashboard", authMode:"landing", armed:null, csv:null, tour:null,
  requestedRoute:null, fromHistory:false,
  demo:false,        // true while the sample workspace is open (no Firebase reads or writes)
  find:{q:"", location:null, radius:"25"},
  shifts:{mode:"list", allHours:false},
  disclosures:new Set(), club:undefined,
  ev:{tab:"upcoming", q:""}, cal:TODAY.slice(0, 7),
  ciEvent:null, vq:"",
};

/* ----- Lookups ----- */
const currentUser = () => state.users.find(u => u.id === state.session.userId) || null;
// Unknown or hidden users (for example, when the database doesn't let you see someone's
// contact details) come back as a plain placeholder so screens never break.
const userById = id => state.users.find(u => u.id === id) || {id, name:memberName(id), email:(state.memberships.find(m => m.userId === id) || {}).email || "", phone:"", role:"volunteer", skills:[], availability:[], hidden:true};
const eventById = id => state.events.find(e => e.id === id);
const coordinatorName = () => (state.users.find(u => isOrganizationOrganizer(u) && u.admin) || state.users.find(u => isOrganizationOrganizer(u) && u.verified) || {name:"Volunteer Coordinator"}).name;

/* ----- Registrations ----- */
// People holding a real spot (waitlisted and cancelled people don't count).
const HOLDS_SPOT = ["registered", "attended", "no-show"];
const activeRegs = eid => state.regs.filter(r => r.eventId === eid && HOLDS_SPOT.includes(r.status));
const spotsLeft = e => e.slots - (e.registeredCount ?? activeRegs(e.id).length);
// A user's current registration for an event, including waitlist (ignores cancelled).
const myReg = (uid, eid) => state.regs.find(r => r.userId === uid && r.eventId === eid && r.status !== "cancelled");
// Waitlist in first-come, first-served order.
const registrationOrder = r => r.createdAt?.toMillis?.() ?? (typeof r.id === "number" ? r.id / 100 : Number.MAX_SAFE_INTEGER);
const compareRegistrations = (a, b) => registrationOrder(a) - registrationOrder(b) || String(a.id).localeCompare(String(b.id));
const waitlistFor = eid => state.regs.filter(r => r.eventId === eid && r.status === "waitlist").sort(compareRegistrations);
const waitlistHasRoom = e => (e.waitlistCount ?? waitlistFor(e.id).length) < 50;
const waitlistPosition = r => DB.live && Cloud.workspaceURL() ? Cloud.bookingPositions?.[r.eventId] || 0 : waitlistFor(r.eventId).findIndex(x => x.id === r.id) + 1;

// Does this user already have a shift that overlaps event e on the same day?
function findClash(uid, e){
  return state.regs
    .filter(r => r.userId === uid && r.status === "registered" && r.eventId !== e.id)
    .map(r => eventById(r.eventId))
    .find(o => o?.date === e.date && o.start < e.end && e.start < o.end);
}

const canRequestShift = (e, u) => !eventHasEnded(e) && canSeeEvent(e,u) && isVerified(e) &&
  !myReg(u.id,e.id) && !findClash(u.id,e);

// When spots open up, move people off the waitlist in order.
// Skips anyone who now has a clashing shift. Stops at anyone this person isn't allowed
// to change, so nobody jumps the line. Returns the promoted registrations.
function fillFromWaitlist(e){
  const promoted = [];
  if (DB.live && Cloud.workspaceURL()) return promoted;
  if (e.date < TODAY) return promoted;
  for (const r of waitlistFor(e.id)){
    if (spotsLeft(e) <= 0) break;
    if (findClash(r.userId, e)) continue;
    if (!DB.canManageReg(r)) break;
    DB.update("regs", r, {status:"registered"});
    // Same id on every device, so if two devices promote at once the person still gets one notice
    notify(r.userId, `A spot opened up. You're now signed up for ${e.title} on ${fmtDate(e.date)}.`, `spot-${r.id}`, e.clubId);
    promoted.push(r);
  }
  return promoted;
}

// Fixes overbooking. If two people grab the last spot at almost the same moment, both
// devices may save a sign-up before hearing about the other one (a "race condition").
// Sign-up ids are based on the time they were made, so the newest sign-ups beyond the
// limit move to the waitlist. Every device runs this, and each only changes what it's
// allowed to (your own sign-up, or any sign-up if you manage the event), so it settles
// within about a second. Returns the sign-ups that were moved.
function fixOverbooking(e){
  const moved = [];
  if (e.date < TODAY) return moved;
  const extra = activeRegs(e.id).length - e.slots;
  if (extra <= 0) return moved;
  const newest = activeRegs(e.id).filter(r => r.status === "registered").sort((a, b) => compareRegistrations(b, a)).slice(0, extra);
  for (const r of newest){
    if (!DB.canManageReg(r)) continue;
    DB.update("regs", r, {status:"waitlist"});
    const me = currentUser(), pos = waitlistPosition(r);
    notify(r.userId, `Someone took the last spot in ${e.title} a moment before you. You're #${pos} on the waitlist and will be signed up automatically if a spot opens.`, `bump-${r.id}`, e.clubId);
    if (me && r.userId === me.id) toast(`Someone took the last spot in ${e.title} just before you. You're #${pos} on the waitlist.`, "bad");
    moved.push(r);
  }
  return moved;
}

/* ----- Notices (personal updates) and announcements ----- */
// clubId lets club officers send updates to their own members (the database checks this).
function notify(uid, text, key, clubId){
  if (!DB.canNotify(uid, clubId)) return;
  if (key && state.notices.some(n => n.id === key)) return;
  DB.add("notices", {id:key || DB.newId("notices"), userId:uid, text, at:new Date().toISOString(), read:false, clubId:clubId || null});
}
const noticesFor = uid => state.notices.filter(n => n.userId === uid).sort((a, b) => b.at.localeCompare(a.at));

// Announcements go to everyone, or only to people signed up for one event.
function announcementsFor(u){
  return state.announcements
    .filter(a => a.audience === "all" || a.delivered ||
      (a.recipientIds ? a.recipientIds.includes(u.id) : !DB.live &&
        [...activeRegs(+a.audience), ...waitlistFor(+a.audience)].some(r => r.userId === u.id)))
    .sort((a, b) => b.at.localeCompare(a.at));
}
const readSet = uid => new Set(userById(uid).reads || []);
function unreadCount(u){
  const seen = readSet(u.id);
  return membershipsOf(u.id).reduce((n,m)=>n+Math.max(0,m.unread||0),0) + announcementsFor(u).filter(a => !seen.has(a.id)).length + noticesFor(u.id).filter(n => !n.read).length;
}
function readNotices(notices=[],announcements=[],clubs=[]){
  if (!notices.length && !announcements.length && !clubs.length) return;
  return Cloud.workspace("readInbox",{notices,announcements,clubs}).catch(err=>toast(Cloud.friendly(err),"bad"));
}
function markAllRead(u){
  const ids = announcementsFor(u).map(a => a.id), seen = readSet(u.id);
  if (DB.live) return readNotices(noticesFor(u.id).filter(n=>!n.read).slice(0,100).map(n=>n.id),ids.filter(id=>!seen.has(id)).slice(0,100));
  if (ids.some(id => !seen.has(id))) DB.update("users", u, {reads:ids.slice(0, 1000)});
  noticesFor(u.id).filter(n => !n.read).forEach(n => DB.update("notices", n, {read:true}));
}

/* ----- Trust ----- */
// An event is from a verified organizer if the coordinator who posted it is verified.
// Coordinators with no org of their own belong to the organization set in Settings.
const posterOf = e => { const p = userById(e.postedBy) || {name:"Unknown organizer", org:"(unknown)", verified:false}; return {...p, org:p.org || state.org.name}; };
// Use a published contact. Live volunteers cannot read an organizer’s private sign-in email.
function publishedEventEmail(e){
  return e.serviceContact ?? ((e.clubId ? clubById(e.clubId)?.contact : state.org.contact) || "");
}
function eventEmail(e){
  return publishedEventEmail(e) || (!DB.live ? posterOf(e).email : "");
}
/* ----- Locations ----- */
const homeZip = () => lookupZip(state.org.zip) || lookupZip(DEFAULT_HOME_ZIP);
const orgPlace = () => placeName(homeZip());
const eventHasLocation = e => !!e.addressPoint || !!lookupZip(e.zip) || venueOf(e).east !== undefined;
// Where an event is: the ZIP a coordinator typed for it, or its saved place's position around the home ZIP.
function eventPoint(e){
  if (e.addressPoint) return e.addressPoint;
  if (e.zip && lookupZip(e.zip)) return lookupZip(e.zip);
  const v = venueOf(e);
  return v.east !== undefined ? offsetPoint(homeZip(), v.east, v.north) : homeZip();
}
function eventZipInfo(e){
  if (e.zip && lookupZip(e.zip)) return lookupZip(e.zip);
  const p = eventPoint(e);
  return nearestZip(p.lat, p.lon);
}
function addressOf(e){
  if (e.address) return EventAddress.display(e.address);
  const v = venueOf(e), z = eventZipInfo(e);
  return `${v.address ? v.address + ", " : ""}${z.city}, ${z.st} ${z.zip}`;
}
// The ZIP typed on Find opportunities, if it's a real one.
function searchOrigin(){
  return ui.find.location === null ? userLocation(currentUser()) : lookupZip(ui.find.location);
}
const milesTo = (e, origin) => distanceMiles(origin, eventPoint(e));
// A club authorizes its own listings. This does not establish individual organizer verification.
const isVerified = e => !!posterOf(e).verified || (!!e.clubId && !!clubById(e.clubId));
const openConcerns = () => state.concerns.filter(c => c.status === "open").sort((a, b) => b.at.localeCompare(a.at));

/* ----- Stats ----- */
function userStats(uid){
  const rs = state.regs.filter(r => r.userId === uid);
  const att = rs.filter(r => r.status === "attended");
  return {
    eventHours: sum(att.map(r => r.hours)), outside: approvedOutsideHours(uid),
    hours: sum(att.map(r => r.hours)) + approvedOutsideHours(uid), attended: att.length,
    noShows: rs.filter(r => r.status === "no-show").length,
    upcoming: rs.filter(r => r.status === "registered" && !eventHasEnded(eventById(r.eventId))),
    waitlisted: rs.filter(r => r.status === "waitlist" && !eventHasEnded(eventById(r.eventId))),
  };
}

// Hours from now until an event starts (negative if it already started).
function hoursUntil(e, time = e.start){
  return (shiftInstant(e.date,time) - Date.now()) / 3600000;
}
const eventHasEnded = e => !e || hoursUntil(e,e.end) <= 0;
