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
    if (ui.view !== "hour-alerts"){ this.owner = null; return; }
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
      if (ui.view === "hour-alerts") render();
    }, LOADING_DELAY);
    // Defer the initial redraw when called from render() and keep auth changes isolated.
    queueMicrotask(() => { if (this.owner === owner && ui.view === "hour-alerts") render(); });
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
    if (ui.view === "hour-alerts") render();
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
      ${setup ? '<p>Add the Gmail OAuth credentials to the Vercel project to enable email delivery. You can still preview alerts.</p>' :
        '<p>With a connected mailbox, VolunteerHub checks progress once a day. Members who fall behind receive an email, with a private copy to their club owner.</p>'}
      ${demo ? '<p class="muted small">Connect an organization mailbox in the online workspace to send email.</p>' : ""}
      ${connected ? `<p><b>Sending account</b> ${esc(this.info.sender)}</p>` : ""}
      ${stamp ? `<p class="small"><b>Last check</b> ${esc(stamp)} · ${last.error ? esc(last.error) : `${last.checked} checked · ${last.sent} sent · ${last.review} need delivery review · ${last.missingRecipient} missing a verified recipient · ${last.failed} failed`}</p>` : ""}
      ${failed ? `<p role="status" class="formerr">${esc(this.note)}</p>` : ""}</div><div class="row">${action}${!demo && !failed && !busy ? '<button class="linkbtn" data-act="gmailStatus">Refresh status</button>' : ""}</div></section>`;
  }
};

function clubAlertPanel(club){
  if (!club.req) return "";
  const missing = clubReportOutstanding(club);
  const states = (missing.length ? [] : clubReportRows(club)).map(({m,h}) => ({m, h, pace:HourPace.progress(club.req, h.total)}));
  const behind = states.filter(item => item.pace.behind).sort((a,b) => b.pace.gap - a.pace.gap);
  const example = behind[0];
  const limit = club.req.alertGap ?? HourPace.defaultGap(club.req.hours);
  return `<section class="club-alert-panel"><div class="spread"><h3>${icon("mail")} Hour alerts</h3><span class="pill ${club.req.emailAlerts ? "good" : ""}">${club.req.emailAlerts ? "Email alerts on" : "Email alerts off"}</span></div>
    <p>The threshold is ${fmtH(limit)} hours below expected progress.</p>
    ${missing.length ? feedFeedback(missing,"member progress for " + club.name,1)
      : `<p><strong>${behind.length} ${behind.length === 1 ? "member is" : "members are"} behind pace.</strong></p>`}
    <p class="small muted">Counts attended club shifts and approved outside hours. The volunteer and club owner receive one check-in per period behind pace.${!DB.live ? " Preview messages stay in this browser." : " A site admin connects the sending account here."}</p>
    ${isClubManager(club.id) && !club.archived ? `<div class="row"><button class="btn secondary sm" data-act="editHourAlerts" data-id="${esc(club.id)}" aria-haspopup="dialog">Configure alerts</button></div>` : ""}
    ${example ? `<div><button class="btn secondary sm" data-act="pacePreview" data-id="${esc(club.id)}" data-v="${esc(example.m.userId)}">Preview alert for ${esc(example.m.name)}</button></div>` : ""}</section>`;
}

function previewHourAlert(clubId, userId){
  const club = clubById(asId(clubId));
  if (!club?.req || !isClubManager(club.id)) return;
  const member = membershipOf(club.id, asId(userId)), owner = membershipOf(club.id, club.createdBy);
  if (!member) return;
  const earned = clubHours(club.id, member.userId).total, pace = HourPace.progress(club.req, earned);
  if (!pace.behind) return toast("This member is on pace.");
  const link = new URL(location.href); link.hash = ""; link.search = "";
  const message = HourPace.message(club, member.name, earned, pace, link.protocol === "file:" ? "" : link.href);
  openModal(`<div class="spread"><h2>Hour alert preview</h2><button class="btn secondary sm" data-act="close">Close</button></div>
    <p class="muted small">Preview only. Opening this message sends no email.</p>
    <dl class="mail-addresses"><dt>Volunteer</dt><dd>${esc(member.email)}</dd><dt>Owner · Bcc</dt><dd>${esc(owner?.email || "No owner assigned")}</dd><dt>Subject</dt><dd>${esc(message.subject)}</dd></dl>
    <div class="mail-body">${message.body.split("\n\n").map(line => "<p>" + esc(line) + "</p>").join("")}</div>`);
}

function hourAlertsView(user){
  const clubs = managedClubs(user).filter(c => !isOpenClub(c) && !c.archived);
  return `<header class="head"><h1>Low-hours alerts</h1></header>
    ${user.admin ? GmailAlerts.panel() : ""}
    <div class="stack alert-club-list">
      ${clubs.map(club => `<section class="section"><div class="spread"><h2>${esc(club.name)}</h2>
        ${club.req ? "" : `<button class="btn secondary sm" data-act="clubGoal" data-id="${club.id}">Set hour goal</button>`}</div>
        ${club.req ? clubAlertPanel(club) : '<p class="muted">Set a term goal to enable alerts for this club.</p>'}</section>`).join("")}
    </div>`;
}

function openHourAlertSettings(id){
  const club = clubById(id);
  if (!club?.req || club.archived || isOpenClub(club) || !isClubManager(id)) return;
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
  if (!club?.req || club.archived || isOpenClub(club) || !isClubManager(club.id)) return;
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
