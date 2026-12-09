/*
 * guest.js
 * Guest passes: volunteers join from a coordinator's link or QR code without creating an account.
 *   - A link looks like  index.html?invite=K7Q2M9PX4TRA            (general guest link)
 *                        index.html?join=HOSA-7K2PQM               (join a club as a guest)
 *                        either one plus &event=123                (open that event after joining)
 *   - In live mode a guest is a Firebase anonymous sign-in saved in this browser. The database
 *     only accepts a guest profile when the invite or club code is active (see firestore.rules).
 *   - A guest can add an email and password later so their hours follow them to other devices.
 * Only coordinators need full accounts.
 */
"use strict";

const INVITE_PATTERN = /^[A-Z0-9]{12}$/;
const CLUB_CODE_PATTERN = /^[A-Z0-9]{2,6}-([A-Z0-9]{6}|[A-Z0-9]{12})$/;
const GUEST_FLAG = "volunteerhub-guest";   // this browser holds a guest pass (keep the sign-in after the tab closes)

/* ----- Links ----- */
// Reads ?invite=, ?join= and ?event= once at start-up, then removes them from the address bar.
function readInviteFromURL(){
  let params;
  try { params = new URLSearchParams(location.search); } catch(e){ return null; }
  if (!["invite", "join", "event","shift","coordinator"].some(key => params.has(key))) return null;
  const invite = normalizeCode(params.get("invite") || ""), join = normalizeCode(params.get("join") || "");
  const event = Number(params.get("event"));
  const code = INVITE_PATTERN.test(invite) ? invite : CLUB_CODE_PATTERN.test(join) ? join : "";
  try { history.replaceState(history.state, "", location.pathname + location.hash); } catch(e){}
  const sample = params.get("sample") === "1";
  if (params.has("shift") || params.has("coordinator")){
    const type = params.has("shift") ? "event" : "coordinator";
    const pass = params.get(type === "event" ? "shift" : "coordinator");
    return {type,sample,code:/^[0-9a-f]{48}$/.test(pass) ? pass : "",broken:!(/^[0-9a-f]{48}$/.test(pass))};
  }
  if (code && Number.isSafeInteger(event) && event > 0){
    return {type:"event",code,legacyKind:CLUB_CODE_PATTERN.test(code) ? "club" : "organization",legacyEventId:event};
  }
  return {code, club:CLUB_CODE_PATTERN.test(code), event:Number.isSafeInteger(event) && event > 0 ? event : null,
    broken:Boolean(invite || join) && !code};
}
function workspaceCode(){
  return Array.from(crypto.getRandomValues(new Uint8Array(24)),byte => byte.toString(16).padStart(2,"0")).join("");
}
function workspaceLink(type,code,sample = false){
  const params = new URLSearchParams({[type === "event" ? "shift" : "coordinator"]:code});
  if (sample) params.set("sample","1");
  return `${location.origin}${location.pathname}?${params}#join`;
}
function guestLink(code){
  const params = new URLSearchParams();
  params.set(CLUB_CODE_PATTERN.test(code) ? "join" : "invite", code);
  return `${location.origin}${location.pathname}?${params}#join`;
}
function makeInviteCode(){
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", random = crypto.getRandomValues(new Uint8Array(12));
  return [...random].map(byte => alphabet[byte % alphabet.length]).join("");
}
const myInvite = u => (state.invites || []).find(i => i.createdBy === u.id && i.active) || null;

/* ----- QR codes (drawn locally with the bundled qrcode-generator library; nothing is sent anywhere) ----- */
function qrMatrix(text){
  const qr = qrcode(0, "M");
  qr.addData(text); qr.make();
  const n = qr.getModuleCount();
  return {n, dark:(r, c) => qr.isDark(r, c)};
}
function qrSVG(text, label){
  const {n, dark} = qrMatrix(text), margin = 4, size = n + margin * 2;
  let path = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) path += `M${c + margin} ${r + margin}h1v1h-1z`;
  return `<svg class="qr-code" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label)}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
function downloadQR(text, title){
  const {n, dark} = qrMatrix(text), scale = 12, margin = 4, size = (n + margin * 2) * scale, caption = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size + caption;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) g.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
  g.font = "600 22px system-ui, sans-serif"; g.textAlign = "center";
  g.fillText(String(title).slice(0, 48), size / 2, size + 22);
  g.font = "16px system-ui, sans-serif"; g.fillStyle = "#333";
  g.fillText(linkCaption(text), size / 2, size + 48);
  canvas.toBlob(blob => {
    if (!blob) return toast("Your browser couldn't create the image. Take a screenshot of the code instead.", "bad");
    const a = document.createElement("a"), href = URL.createObjectURL(blob);
    a.href = href; a.download = `volunteerhub-qr-${String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "guest"}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    toast("QR code downloaded.");
  }, "image/png");
}
function linkCaption(link){
  return new URL(link).searchParams.has("join")
    ? "Scan to join the club on VolunteerHub."
    : "Scan to volunteer with VolunteerHub.";
}
function shareBlock(link, title){
  return `<div class="share-block">${qrSVG(link, `QR code for ${title}`)}
    <div class="stack">
      <div class="field"><label for="share-link">Guest link</label><input id="share-link" class="share-link" value="${esc(link)}" readonly></div>
      <div class="row"><button class="btn" type="button" data-act="copyLink" data-v="${esc(link)}">Copy link</button>
        <button class="btn secondary" type="button" data-act="downloadQR" data-v="${esc(link)}" data-id="${esc(title)}">Download QR code</button></div>
      <p class="muted small">Print the QR code on a flyer or show it on a screen. People who scan it can sign up without making an account.</p>
    </div></div>`;
}
function openShare(title, intro, link, extra = ""){
  openModal(`<div class="spread"><h2>Share ${esc(title)}</h2><button class="btn secondary sm" data-act="close">Close</button></div>
    <p class="muted">${intro}</p>${shareBlock(link, title)}${extra}`);
}

/* ----- Coordinator: guest link page ----- */
function cInvite(u){
  const invite = myInvite(u), canInvite = !DB.live || DB.isVerifiedCoordinator(u);
  const link = invite ? guestLink(invite.code) : "";
  return `<div class="head"><div><h1>Invite volunteers</h1><p class="muted">Volunteers join from your link or QR code. They don't need an account. Only coordinators do.</p></div></div>
    <section class="card stack" aria-labelledby="guest-link-title">
      <h2 id="guest-link-title">Your guest link</h2>
      ${!canInvite ? `<p class="muted">A site admin must verify your organizer account before you can invite guests.</p>`
        : invite ? `${shareBlock(link, state.org.name !== "Your Organization" ? state.org.name : "VolunteerHub")}
          <div class="row">${armBtn(`newinvite:${invite.code}`, "Make a new link", "Old link and QR code stop working", "secondary sm")}</div>
          <p class="muted small">Guests who already joined keep their access when you make a new link.</p>`
        : `<p class="muted">You don't have a guest link yet.</p><div class="row"><button class="btn" data-act="createInvite">Create guest link</button></div>`}
    </section>
    <section class="card stack" aria-labelledby="guest-how-title">
      <h2 id="guest-how-title">How guest passes work</h2>
      <ul class="plain-list">
        <li>Guests enter their name and accept the volunteer waiver. Then they can sign up for shifts, join clubs, and log outside hours.</li>
        <li>The guest pass is saved in the browser they used. They can add an email from their Profile page to keep their hours on any device.</li>
        <li>To share one event, open it under Events and choose <b>Share</b>. To fill a club, use <b>Share join link</b> on the club's page.</li>
        <li>Guests without an email don't receive Gmail hour alerts.</li>
      </ul>
    </section>`;
}
async function createInvite(old){
  const u = currentUser();
  if (DB.live && !DB.isVerifiedCoordinator(u)) return;
  const record = {code:makeInviteCode(), createdBy:u.id, createdAt:TODAY, active:true};
  if (!DB.live){
    state.invites = (state.invites || []).map(i => i.code === old ? {...i, active:false} : i).concat(record);
    save(); render(); return toast(old ? "New guest link created. The old link no longer works." : "Guest link created.");
  }
  return runPending("invite", "Creating guest link…", document.querySelector('[data-act="createInvite"], [data-act="arm"][data-v^="newinvite"]'),
    () => Cloud.createInvite(record, old), () => toast(old ? "New guest link created. The old link no longer works." : "Guest link created."),
    err => toast(Cloud.friendly(err), "bad"));
}
// Event links reuse the club's join code for club events, otherwise the coordinator's guest link.
function shareEvent(id){
  const u = currentUser(), event = eventById(id);
  if (!event || !canManageEvent(event) || eventHasEnded(event)) return;
  const renderLink = ({code}) => openShare(event.title,
    `Share this link to sign up for ${esc(event.title)} on ${fmtDate(event.date)}. It gives access to this event.`,
    workspaceLink("event",code,ui.demo),
    `<p class="share-revoke"><button class="linkbtn" type="button" data-act="revokeEventLink" data-v="${code}" aria-haspopup="dialog">Turn off this event link</button></p>`);
  if (DB.live) return runPending("share-event:" + id,"Opening the event link…",document.activeElement,
    () => Cloud.workspace("createLink",{eventId:id}),renderLink,error => toast(Cloud.friendly(error),"bad"));
  const links = state.workspaceLinks ||= {};
  let code = Object.keys(links).find(key => links[key].eventId === id && !links[key].revoked);
  if (!code){
    code = workspaceCode();
    links[code] = {eventId:id,createdBy:u.id};
    save();
  }
  renderLink({code});
}

function revokeEventLink(code,opener){
  openConfirmation({title:"Turn off this event link?",detail:"The link and QR code will stop accepting sign-ups. Existing registrations stay on the roster.",
    label:"Turn off link",key:"revoke-link",compact:true,opener}, trigger => {
    const done = () => { closeModal(); toast("Event link turned off."); };
    if (DB.live) return runPending("revoke-link","Turning off link…",trigger,() => Cloud.workspace("revokeLink",{code}),done,
      error => confirmationError(trigger,Cloud.friendly(error)));
    if (state.workspaceLinks?.[code]) state.workspaceLinks[code].revoked = true;
    save(); done();
  });
}
function shareClub(id){
  const c = clubById(id), code = state.clubCodes[id];
  if (!c || c.archived || !code || !isClubManager(id)) return;
  openShare(c.name, `Anyone who opens this link or scans the code joins ${esc(c.name)}. People without an account join as guests.`, guestLink(code));
}

/* ----- Visitor: guest welcome screen ----- */
function guestView(){
  if (ui.invite?.type === "event") return eventGuestView();
  if (ui.invite?.type === "coordinator") return coordinatorInviteView();
  const invite = ui.invite, live = Cloud.enabled;
  const orgName = state.org.name && state.org.name !== "Your Organization" ? state.org.name : "";
  const usable = invite && invite.code;
  const what = invite?.club ? "join a club" : invite?.event ? "sign up for a shift" : "volunteer";
  return `<div class="public-site public-auth">${publicHeader()}<main id="main" tabindex="-1"><div class="login-card">
    <div><h1 class="auth-title">${usable ? "Join as a guest" : "This link isn't complete"}</h1>
    <p class="auth-intro">${usable ? `You've been invited to ${what}${orgName ? ` with ${esc(orgName)}` : ""}. You don't need an account.` : "Ask your coordinator for a new link, or scan their QR code again."}</p></div>
    ${live ? loadAccountStatus() : ""}
    ${usable ? `<form id="guestForm" class="stack" novalidate>
      <div class="field"><label for="g-name">Full name</label><input id="g-name" name="name" autocomplete="name" maxlength="80"><span class="ferr" id="e-name"></span></div>
      <div class="field"><label for="g-phone">Phone <span class="muted">(optional)</span></label><input id="g-phone" name="phone" type="tel" maxlength="30" placeholder="555-123-4567" aria-describedby="g-phone-help"><span class="muted small" id="g-phone-help">Coordinators use this if a shift changes.</span><span class="ferr" id="e-phone"></span></div>
      <div class="field"><label class="toggle-inline"><input type="checkbox" name="waiver" id="g-waiver"> I've read and agree to the <button type="button" class="linkbtn" data-act="waiver">volunteer waiver</button></label><span class="ferr" id="e-waiver"></span></div>
      <p class="formerr" id="g-err" role="alert"></p>
      <button class="btn" type="submit">Continue as guest</button>
      <p class="muted small">Your guest pass is saved in this browser. You can add an email later to keep your hours on other devices.</p>
    </form>` : ""}
    <p class="auth-account-link">Have an account? <a href="#login" data-act="authmode" data-v="login">Sign in</a></p>
  </div></main>${publicFooter()}</div>`;
}
function guestProfile(d, invite){
  return {name:d.name.trim(), email:"", phone:d.phone.trim(), role:"volunteer", skills:[], availability:[], zip:"", location:null,
    emergency:"", verified:false, reads:[], toured:Boolean(invite.event), waiverAt:new Date().toISOString(), guest:true, invite:invite.code};
}
function doGuestJoin(form){
  const d = Object.fromEntries(new FormData(form).entries()), invite = ui.invite;
  if (!invite?.code) return;
  const errs = {name:V.name(d.name || ""), phone:V.phone(d.phone || ""), waiver:d.waiver ? "" : "Please read and accept the volunteer waiver to continue."};
  if (!showErrors(form, errs)) return;
  const profile = guestProfile(d, invite), error = () => document.getElementById("g-err");
  if (Cloud.enabled){
    return runPending("auth", "Joining…", form.querySelector('[type="submit"]'), () => Cloud.guestStart(profile),
      null, err => { const el = error(); if (el) el.textContent = Cloud.friendly(err); });
  }
  const valid = invite.club ? Object.values(state.clubCodes).includes(invite.code) : (state.invites || []).some(i => i.code === invite.code && i.active);
  if (!valid){ error().textContent = Cloud.friendly({code:"guest/invite-invalid"}); return; }
  const u = DB.add("users", {id:DB.newId("users"), ...profile});
  state.session.userId = u.id; ui.view = "dashboard"; save(); render();
  toast(`Welcome, ${u.name.split(" ")[0]}! You're in as a guest.`);
  if (!profile.toured) maybeStartTour();
}

/* ----- After signing in: finish what the link asked for ----- */
function consumeInvite(){
  const invite = ui.invite, u = currentUser();
  if (!invite || invite.type || !u || Cloud.previewProfile || (DB.live && (Cloud.loadPhase || Sync.outstanding(["events","clubs","memberships","clubEvents"]).length))) return;
  if (invite.club && invite.code){
    ui.invite = invite.event ? {event:invite.event} : null;    // open the event once the club's events arrive
    joinWithCode(invite.code);
    return;
  }
  if (!invite.event || ui.tour) return;                         // wait until the welcome tour ends
  ui.invite = null;
  openInvitedEvent(invite.event);
}
function openInvitedEvent(id){
  if (eventById(id)) return showEventPopup(id);
  toast("That event is no longer listed. Here are other open shifts.", "bad");
  handlers.nav("find");
}
function joinWithCode(code){
  const u = currentUser(), after = () => setTimeout(consumeInvite, 0);
  const record = clubId => ({id:`${clubId}_${u.id}`, clubId, userId:u.id, role:"member", name:u.name, email:u.email, joinedAt:TODAY, code});
  if (!DB.live){
    const hit = Object.entries(state.clubCodes).find(([, c]) => c === code), clubId = hit ? asId(hit[0]) : null, club = clubById(clubId);
    if (!club) return toast("That club link no longer works. Ask the club for its new link.", "bad");
    if (!membershipOf(clubId, u.id)){ DB.add("memberships", record(clubId)); save(); render(); toast(`Welcome to ${club.name}!`); }
    return after();
  }
  let club;
  runPending("join-club", "Joining club…", null, async () => {
    const id = await Cloud.findClubByCode(code);
    club = clubById(id);
    if (!club) throw new Error("Club unavailable");
    if (membershipOf(id, u.id)) return;
    const m = record(id);
    await DB.commit("memberships", [{id:m.id, record:m}]);
  }, () => { render(); toast(`You're a member of ${club.name}.`); after(); },
  () => toast("That club link no longer works. Ask the club for its new link.", "bad"));
}

/* ----- Guest accounts ----- */
function guestSaveCard(){
  const live = Cloud.enabled;
  return `<section class="card stack guest-save" style="max-width:720px" aria-labelledby="guest-save-title">
    <h2 id="guest-save-title">Keep your hours on any device</h2>
    <p class="muted">You're using a guest pass saved in this browser. If you clear your browser or switch devices, you can't get back in. Add an email and password to keep your shifts and hours. This is optional.</p>
    <form id="guestUpgradeForm" class="stack" novalidate>
      <div class="field"><label for="gu-email">Email</label><input id="gu-email" name="email" type="email" maxlength="254" autocomplete="email"><span class="ferr" id="e-email"></span></div>
      <div class="field"><label for="gu-pass">Password</label><input id="gu-pass" name="password" type="password" autocomplete="new-password" maxlength="128" aria-describedby="gu-pass-help"><span class="muted small" id="gu-pass-help">${live ? "Use 15 to 128 characters." : "Use 8 to 128 characters."}</span><span class="ferr" id="e-password"></span></div>
      <div class="field"><label for="gu-pass2">Confirm password</label><input id="gu-pass2" name="confirm" type="password" autocomplete="new-password" maxlength="128"><span class="ferr" id="e-confirm"></span></div>
      <div class="row"><button class="btn" type="submit">Save my hours</button></div>
    </form>
  </section>`;
}
function doGuestUpgrade(form){
  const d = Object.fromEntries(new FormData(form).entries()), u = currentUser(), live = Cloud.enabled;
  if (!u?.guest) return;
  const email = String(d.email || "").trim().toLowerCase();
  const errs = {email:V.email(email), password:V.password(d.password || "", live), confirm:d.password !== d.confirm ? "Passwords don't match." : ""};
  if (!errs.email && !live && state.users.some(x => x.email === email)) errs.email = "An account with this email already exists.";
  if (!showErrors(form, errs)) return;
  if (live){
    return runPending("guest-upgrade", "Saving your account…", form.querySelector('[type="submit"]'), () => Cloud.upgradeGuest(email, d.password),
      () => toast("Check your email for the verification link. Your hours move to your account once you verify."),
      err => showErrors(form, {email:Cloud.friendly(err)}));
  }
  const h = hashPassword(d.password);
  DB.update("users", u, {email, guest:false, passSalt:h.salt, passHash:h.hash});
  state.memberships.filter(m => m.userId === u.id).forEach(m => { m.email = email; });
  save(); render(); toast("Your hours are saved. Sign in with your email next time.");
}
function guestSignOutPrompt(){
  openModal(`<h2>Sign out of your guest pass?</h2>
    <p>Your guest pass only works in this browser. After you sign out, you can't get back to these shifts and hours unless you save them with an email first.</p>
    <div class="row"><button class="btn" data-act="nav" data-v="profile">Save my hours first</button><button class="btn danger" data-act="logout" data-v="confirm">Sign out anyway</button></div>`);
}


function localInvitation(invite){
  return invite.sample || (OFFLINE_WORKBOOK && !window.FIREBASE_CONFIG?.apiKey);
}
function inviteInput(invite){
  return {code:invite.code,...(invite.legacyKind ? {legacyKind:invite.legacyKind,legacyEventId:invite.legacyEventId} : {})};
}
function localEventInvite(invite){
  const data = invite.sample ? demoWorkspace() : state;
  const link = data.workspaceLinks?.[invite.code];
  const event = data.events.find(item => item.id === (link?.eventId || invite.legacyEventId));
  const club = event?.clubId && data.clubs.find(item => item.id === event.clubId);
  const valid = invite.legacyKind === "club" ? data.clubCodes[event?.clubId] === invite.code
    : invite.legacyKind === "organization" ? data.invites.some(i => i.code === invite.code && i.active && !event?.clubId)
    : link && !link.revoked;
  if (!event || eventHasEnded(event) || club?.archived || !valid) throw {workspaceMessage:"This event link is no longer available."};
  return {data,event,waiver:data.org.waiver};
}
async function loadGuestEvent(){
  const invite = ui.invite;
  if (invite?.type !== "event" || !invite.code) return;
  ui.eventGuest = {loading:true}; render();
  try {
    const result = await (localInvitation(invite) ? localEventInvite(invite) :
      Cloud.workspace("eventPreview",inviteInput(invite),{publicAccess:true}));
    if (ui.invite === invite) ui.eventGuest = {event:result.event,waiver:result.waiver};
  } catch(error){
    if (ui.invite === invite) ui.eventGuest = {error:Cloud.friendly(error)};
  }
  if (ui.invite === invite) render();
}
function invitePage(content){
  return `<div class="public-site public-auth"><a class="pv-skip" href="#main">Skip to content</a>
    <header class="public-header auth-masthead"><a class="public-brand" href="#home" data-act="exitWorkspaceInvite">${LOGO}VolunteerHub</a></header>
    <main id="main" class="auth-spread" tabindex="-1"><div class="login-card link-card">${content}</div></main>${publicFooter()}</div>`;
}
function eventGuestView(){
  const entry = ui.eventGuest || {loading:!!ui.invite?.code,error:"Ask the event organizer for a new link."};
  if (entry.result){
    const waiting = entry.result.status === "waitlist";
    return invitePage(`<h1>${waiting ? "You’re on the waitlist" : "You’re signed up"}</h1>
      <p>${esc(entry.event.title)} · ${fmtDate(entry.event.date)} · ${timeRange(entry.event)}</p>
      ${waiting ? "<p>Position " + entry.result.position + " on the waitlist.</p>" : ""}
      <p>${esc(entry.event.location)}</p><div><a href="#home" class="btn secondary" data-act="exitWorkspaceInvite">Return to VolunteerHub</a></div>`);
  }
  const event = entry.event;
  if (!event) return invitePage(`<h1>Event sign-up</h1><p role="status">${entry.loading ? "Loading the event…" : esc(entry.error)}</p>`);
  const u = currentUser(), signed = u && !u.guest && !ui.invite.sample && !Cloud.previewProfile;
  const needsWaiver = !signed || !u.waiverAt;
  return invitePage(`<div><h1>${esc(event.title)}</h1><p class="shift-when">${fmtDate(event.date,{weekday:"long",month:"long",day:"numeric"})} <span>${timeRange(event)}</span></p>
    <p>${esc(event.location)}</p>${event.desc ? `<p class="shift-description">${esc(event.desc)}</p>` : ""}
    ${event.bring || event.wear || event.minAge ? `<dl class="invite-details">
      ${event.minAge ? `<div><dt>Minimum age</dt><dd>${esc(event.minAge)}</dd></div>` : ""}
      ${event.bring ? `<div><dt>Bring</dt><dd>${esc(event.bring)}</dd></div>` : ""}
      ${event.wear ? `<div><dt>Wear</dt><dd>${esc(event.wear)}</dd></div>` : ""}</dl>` : ""}</div>
    <form id="eventGuestForm" class="stack" novalidate>
      ${signed ? `<p>Signing up as <strong>${esc(u.name)}</strong> · ${esc(u.email)}</p>` : `
      <div class="field"><label for="eg-name">Full name</label><input id="eg-name" name="name" autocomplete="name" maxlength="80" required aria-describedby="e-name"><span id="e-name" class="ferr"></span></div>
      <div class="field"><label for="eg-email">Email</label><input id="eg-email" name="email" autocomplete="email" type="email" maxlength="254" required aria-describedby="eg-contact e-email"><small id="eg-contact" class="muted">Used by the organizer to contact you about the event.</small><span id="e-email" class="ferr"></span></div>`}
      ${signupComments("eg-comments")}
      ${needsWaiver ? `<details class="disclosure" id="event-guest-waiver"><summary>Read the volunteer waiver</summary><div class="waiver-text">${esc(entry.waiver || DEFAULT_WAIVER)}</div></details>
        <div class="field"><label class="toggle-inline"><input id="eg-waiver" name="waiver" type="checkbox" required aria-describedby="e-waiver"> I agree to the volunteer waiver.</label><span id="e-waiver" class="ferr"></span></div>` : ""}
      <p class="formerr" id="event-guest-error" role="alert"></p>
      <button class="btn" type="submit">${(event.registeredCount ?? 0) >= event.slots ? "Join waitlist" : "Sign up for event"}</button>
    </form>`);
}
function saveEventGuest(form){
  const invite = ui.invite, entry = ui.eventGuest;
  if (!invite?.code || !entry?.event) return;
  const payload = new FormData(form), name = String(payload.get("name") || "").trim(), email = String(payload.get("email") || "").trim().toLowerCase();
  const comments = String(payload.get("comments") || "").trim(), waiver = payload.has("waiver");
  const u = currentUser(), signed = Boolean(u && !u.guest && !invite.sample && !Cloud.previewProfile);
  if (!showErrors(form,{name:signed ? "" : V.name(name),email:signed ? "" : V.email(email),
    comments:V.text(comments,"comments",0,500,true),waiver:(!signed || !u.waiverAt) && !waiver ? "Read and accept the volunteer waiver." : ""})) return;
  const done = result => {
    if (ui.invite !== invite) return;
    ui.eventGuest = {...entry,result}; render();
    $("#page-title")?.focus();
  };
  const failure = error => { const target = $("#event-guest-error"); if (target) target.textContent = Cloud.friendly(error); };
  if (!localInvitation(invite)) return runPending("event-guest","Saving your sign-up…",form.querySelector('[type="submit"]'),
    () => Cloud.workspace("register",{...inviteInput(invite),name,email,comments,waiver},{publicAccess:!signed}),done,failure);
  try {
    const {event,data} = localEventInvite(invite);
    const existing = data.regs.find(r => r.eventId === event.id && (signed ? r.userId === u.id : r.guestEmail === email) && r.status !== "cancelled");
    if (signed && findClash(u.id,event)) throw {workspaceMessage:"This event overlaps another sign-up on your schedule."};
    const booked = data.regs.filter(r => r.eventId === event.id && HOLDS_SPOT.includes(r.status)).length;
    const waiting = data.regs.filter(r => r.eventId === event.id && r.status === "waitlist");
    const status = existing?.status || (booked < event.slots ? "registered" : "waitlist");
    if (!existing){
      data.regs.push({id:nid(data.regs),eventId:event.id,userId:signed ? u.id : "guest_" + workspaceCode(),status,hours:0,
        comments,linked:true,...(signed ? {} : {guestName:name,guestEmail:email,waiverAt:new Date().toISOString()})});
      if (invite.sample) localStorage.setItem(DEMO_KEY,JSON.stringify(data));
      else save();
    }
    done({status,position:status === "waitlist" ? existing ? waiting.indexOf(existing)+1 : waiting.length+1 : 0});
  } catch(error){ failure(error); }
}

function coordinatorInviteView(){
  const account = Cloud.previewProfile || currentUser();
  const title = "<h1>Club coordinator invitation</h1>";
  if (!ui.invite?.code) return invitePage(title + "<p>Ask the club for a fresh invitation.</p>");
  if (!account) return invitePage(title + `<p>Sign in with a verified account to accept the invitation.</p>
    <div class="row"><a class="btn" href="#login" data-act="authmode" data-v="login">Sign in</a>
    <a class="btn secondary" href="#signup" data-act="authmode" data-v="signup">Create an account</a></div>`);
  if (Cloud.previewProfile) return invitePage(title + verificationPanel(account));
  return invitePage(title + `<p>Accept the invitation as <strong>${esc(account.name)}</strong>.</p>
    <p class="formerr" role="alert" id="coordinator-link-error"></p>
    <div class="row"><button class="btn" type="button" data-act="acceptCoordinatorLink">Accept invitation</button>
    <a class="btn secondary" href="#home" data-act="exitWorkspaceInvite">Go back</a></div>`);
}
function acceptCoordinatorLink(){
  const invite = ui.invite, account = currentUser();
  if (invite?.type !== "coordinator" || !account || account.guest || Cloud.previewProfile) return;
  const done = ({id,name}) => {
    ui.invite = null; ui.club = id; handlers.nav("manage"); toast(`You can now manage ${name}.`);
  };
  const error = e => { const el = $("#coordinator-link-error"); if (el) el.textContent = Cloud.friendly(e); };
  if (DB.live) return runPending("accept-coordinator","Accepting…",document.activeElement,
    () => Cloud.workspace("acceptCoordinator",{code:invite.code}),done,error);
  const link = state.workspaceLinks?.[invite.code], club = link && clubById(link.clubId);
  if (!club || club.archived || link.expiresAt <= Date.now() || (link.usedBy && link.usedBy !== account.id)
      || (link.address && link.address !== account.email)){
    return error({workspaceMessage:"This invitation is unavailable for this account."});
  }
  const existing = membershipOf(club.id,account.id);
  if (existing?.role === "member") existing.role = "officer";
  if (!existing) DB.add("memberships",{id:club.id+"_"+account.id,clubId:club.id,userId:account.id,role:"officer",name:account.name,email:account.email,joinedAt:TODAY});
  link.usedBy = account.id; save(); done(club);
}
