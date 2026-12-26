"use strict";

// The browser only asks for consent and reads connection health. The sending
// credential remains server-only and the daily job runs on Vercel.
const GmailAlerts = {
  owner:null, phase:"idle", info:null, note:"",

  async request(action){
    const user = Cloud.auth?.currentUser;
    if (!DB.live || !currentUser()?.admin || !user) throw new Error("Sign in as a site admin.");
    const url = "/api/gmail?action=" + action;
    return Cloud.post(url,{},{read:action === "status"});
  },

  observe(user){
    if (!DB.live || !user?.admin){ this.owner = null; this.phase = "idle"; this.info = null; this.note = ""; return; }
    if (ui.view !== "settings"){ this.owner = null; return; }
    const url = new URL(location.href), result = url.searchParams.get("gmail");
    if (result){
      url.searchParams.delete("gmail"); history.replaceState(history.state, "", url);
      if (result === "cancelled") toast("Google consent was cancelled.");
      if (result === "failed") toast("Google couldn’t finish connecting. Start Connect Gmail again.", "bad");
    }
    if (this.owner !== user.id){
      this.owner = user.id; this.phase = "idle"; this.info = null; this.note = "";
    }
    if (this.phase === "idle") this.act("status");
  },

  async act(action){
    const owner = this.owner;
    if (!owner || !DB.live || this.phase === "busy") return;
    this.phase = "busy"; this.note = "";
    const pending = this.pending = {action,show:false};
    const feedback = setTimeout(() => {
      if (this.pending !== pending || this.owner !== owner || this.phase !== "busy") return;
      pending.show = true;
      if (ui.view === "settings") render();
    }, LOADING_DELAY);
    // Defer the initial redraw when called from render() and keep auth changes isolated.
    queueMicrotask(() => { if (this.owner === owner && ui.view === "settings") render(); });
    try {
      const result = await this.request(action);
      if (this.pending !== pending || this.owner !== owner || currentUser()?.id !== owner || !DB.live) return;
      if (action === "connect"){
        const target = new URL(result.url);
        if (target.origin !== "https://accounts.google.com") throw new Error("Could not start Google consent.");
        location.assign(target.href);
        return;
      }
      this.info = result;
      this.phase = "ready";
    } catch (error){
      if (this.pending !== pending || this.owner !== owner) return;
      Sync.report("connector", "gmail", {code:error.name === "TimeoutError" ? "deadline-exceeded" : error.message === "Site admin access is required." ? "permission-denied" : "unavailable"});
      this.phase = "error";
      this.note = (error.message === "Site admin access is required." ? error.message : "Couldn’t connect to Gmail. Check the mailbox setup on Vercel and try again.");
    } finally {
      clearTimeout(feedback);
    }
    if (ui.view === "settings") render();
  },

  panel(){
    const demo = !DB.live, busy = !demo && ["idle","busy"].includes(this.phase), failed = !demo && this.phase === "error";
    const connected = !demo && this.info?.connected;
    const inFlight = {connect:"Opening Gmail consent…",disconnect:"Disconnecting Gmail…",status:"Checking the Gmail connection…"};
    const setup = !demo && !busy && !failed && this.info?.configured === false;
    const status = setup ? "Setup needed" : demo ? "Preview only" : busy ? "Pending" : failed ? "Unavailable" : connected ? "Connected" : "Disconnected";
    const last = this.info?.last;
    const stamp = last?.at ? new Date(last.at).toLocaleString(undefined, {dateStyle:"medium",timeStyle:"short"}) : "";
    let action = "";
    if (demo || setup) action = "";
    else if (failed) action = '<button class="btn secondary" data-act="gmailStatus">Retry connection</button>';
    else if (connected) action = (last?.error ? '<button class="btn" data-act="gmailConnect">Reconnect Gmail</button> ' : "") + '<button class="btn secondary" data-act="gmailDisconnectPrompt">Disconnect Gmail</button>';
    else action = '<button class="btn" data-act="gmailConnect"' + (busy ? " disabled" : "") + '>Connect Gmail</button>';
    return `<section class="mail-panel" aria-labelledby="gmail-heading">
      <div class="mail-heading"><span class="mail-symbol">${icon("mail")}</span><div><h2 id="gmail-heading">Gmail hour alerts</h2><span class="mail-status">${esc(status)}</span></div></div>
      <div class="mail-copy">
      ${busy && this.pending?.show ? `<p class="load-status load-inline" role="status">${inFlight[this.pending.action]}</p>` : ""}
      ${setup ? '<p>Add the Gmail OAuth credentials to the Vercel project to enable email delivery.</p>' :
        '<p>With a connected mailbox, VolunteerHub checks progress once a day. Members who fall behind receive an email, with a private copy to their club owner.</p>'}
      ${demo ? '<p class="muted small">Connect an organization mailbox in the online workspace to send email.</p>' : ""}
      ${connected ? `<p><b>Sending account</b> ${esc(this.info.sender)}</p>` : ""}
      ${stamp ? `<p class="small"><b>Last check</b> ${esc(stamp)} · ${last.error ? esc(last.error) : `${last.checked} checked · ${last.sent} sent · ${last.review} need delivery review · ${last.missingRecipient} missing a verified recipient · ${last.failed} failed`}</p>` : ""}
      ${failed ? `<p role="status" class="formerr">${esc(this.note)}</p>` : ""}</div><div class="row">${action}${!demo && !failed && !busy ? '<button class="linkbtn" data-act="gmailStatus">Refresh status</button>' : ""}</div></section>`;
  }
};

function alertClubs(user){
  if (!user) return [];
  return managedClubs(user).filter(club => !club.archived && !isOpenClub(club) &&
    (club.createdBy === user.id || membershipOf(club.id,user.id)?.role === "officer"));
}

function clubAlertPanel(club){
  const threshold = club.req.alertGap ?? HourPace.defaultGap(club.req.hours);
  return `<div class="club-alert-panel"><p>Email alerts ${club.req.emailAlerts ? "on" : "off"} · ${fmtH(threshold)}-hour shortfall threshold</p>
    <div><button class="btn secondary sm" data-act="editHourAlerts" data-id="${esc(club.id)}" aria-haspopup="dialog">Configure alerts</button></div></div>`;
}

function hourAlertsView(user){
  const clubs = alertClubs(user);
  return `<header class="head"><h1>Low-hours alerts</h1></header>
    <div class="stack alert-club-list">
      ${clubs.map(club => `<section class="section"><div class="spread"><h2>${esc(club.name)}</h2>
        ${club.req ? "" : `<button class="btn secondary sm" data-act="clubGoal" data-id="${club.id}">Set hour goal</button>`}</div>
        ${club.req ? clubAlertPanel(club) : '<p class="muted">Set a term goal to enable alerts for this club.</p>'}</section>`).join("")}
    </div>`;
}

function openHourAlertSettings(id){
  const club = clubById(id);
  if (!club?.req || club.archived || isOpenClub(club) || !alertClubs(currentUser()).some(item => item.id === id)) return;
  openModal(`<form class="stack" id="hourAlertsForm" data-club="${esc(id)}" novalidate>
    <h2>Low-hours alerts for ${esc(club.name)}</h2>
    <label class="toggle-inline"><input id="cl-alerts" type="checkbox" name="emailAlerts" ${club.req.emailAlerts ? "checked" : ""}> Email members who fall behind</label>
    <div class="field"><label for="cl-gap">Shortfall threshold in hours</label>
      <input id="cl-gap" name="alertGap" type="number" min=".25" max="${club.req.hours}" step=".25"
        value="${esc(club.req.alertGap ?? "")}" aria-describedby="alert-gap-hint e-alertGap">
      <small id="alert-gap-hint" class="muted">Leave blank to use ${fmtH(HourPace.defaultGap(club.req.hours))} hours.</small><span id="e-alertGap" class="ferr"></span>
    </div>
    <p class="muted">Members receive an email, with a private copy to the club owner.</p>
    ${progressRegion(`club-alerts:${id}`)}
    <p id="hour-alert-error" role="alert" class="formerr" hidden></p>
    <div class="row"><button type="button" class="btn secondary" data-act="close">Cancel</button><button type="submit" class="btn">Save alerts</button></div>
  </form>`,{dismissOnBackdrop:false});
}

function saveHourAlertSettings(form){
  const club = clubById(asId(form.dataset.club));
  if (!club?.req || club.archived || isOpenClub(club) || !alertClubs(currentUser()).some(item => item.id === club.id)) return;
  const text = form.elements.alertGap.value.trim(), gap = Number(text);
  const badGap = form.elements.alertGap.validity.badInput || (text && !(gap >= .25 && gap <= club.req.hours && Number.isInteger(gap*4)));
  if (!showErrors(form,{alertGap:badGap ? "Enter quarter hours up to the club’s term goal." : ""})) return;
  const req = {...club.req,emailAlerts:form.elements.emailAlerts.checked};
  if (text) req.alertGap = gap;
  else delete req.alertGap;
  const message = form.querySelector("#hour-alert-error");
  message.hidden = true;
  const done = () => { if (form.isConnected) closeModal(); render(); toast("Alert settings saved."); };
  if (DB.live) return saveLiveRecords(`club-alerts:${club.id}`,"Saving alerts…",form.querySelector('[type="submit"]'),
    "clubs",[{id:club.id,fields:{req}}],done,error => {
      const text = `Couldn’t save alerts. ${Cloud.friendly(error)}`;
      if (!form.isConnected) return toast(text,"bad");
      message.textContent = text;
      message.hidden = false;
    });
  DB.update("clubs",club,{req}); save(); done();
}
