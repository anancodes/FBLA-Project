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
      ${setup ? '<p>Add the Gmail OAuth credentials to the Vercel project to enable email delivery.</p>' :
        '<p>With a connected mailbox, VolunteerHub checks progress once a day. Members who fall behind receive an email, with a private copy to their club owner.</p>'}
      ${demo ? '<p class="muted small">Connect an organization mailbox in the online workspace to send email.</p>' : ""}
      ${connected ? `<p><b>Sending account</b> ${esc(this.info.sender)}</p>` : ""}
      ${stamp ? `<p class="small"><b>Last check</b> ${esc(stamp)} · ${last.error ? esc(last.error) : `${last.checked} checked · ${last.sent} sent · ${last.review} need delivery review · ${last.missingRecipient} missing a verified recipient · ${last.failed} failed`}</p>` : ""}
      ${failed ? `<p role="status" class="formerr">${esc(this.note)}</p>` : ""}</div><div class="row">${action}${!demo && !failed && !busy ? '<button class="linkbtn" data-act="gmailStatus">Refresh status</button>' : ""}</div></section>`;
  }
};

function alertClubs(user){
  return user ? managedClubs(user).filter(club => !club.archived) : [];
}

function eligibleAlertClubs(user){
  return alertClubs(user).filter(club=>!isOpenClub(club) && club.req);
}

function hourAlertsView(user){
  const clubs = alertClubs(user).sort((a,b)=>a.name.localeCompare(b.name));
  const eligible = eligibleAlertClubs(user);
  return `<header class="head"><h1>Low-hours alerts</h1>
    ${eligible.length > 1 && eligible.length <= 100 ? '<button class="btn" type="button" data-act="editHourAlerts" aria-haspopup="dialog">Configure all eligible clubs</button>' : ""}</header>
    <div class="alert-club-list">
      ${clubs.length ? clubs.map(club=>{
        const open = isOpenClub(club), threshold = club.req?.alertGap ?? HourPace.defaultGap(club.req?.hours);
        return `<section class="alert-club-row">
          <div><h2>${esc(club.name)}</h2><p class="muted">${open ? "Open clubs don’t have member hour goals." :
            club.req ? `Email alerts ${club.req.emailAlerts ? "on" : "off"} · ${fmtH(threshold)}-hour shortfall threshold` :
            "Set a term goal to enable alerts."}</p></div>
          ${open ? "" : club.req ? `<div><button class="btn secondary" data-act="editHourAlerts"
            data-id="${esc(club.id)}" aria-haspopup="dialog">Configure alerts</button></div>` :
            `<button class="btn secondary" data-act="clubGoal" data-id="${club.id}" aria-haspopup="dialog">Set hour goal</button>`}
        </section>`;
      }).join("") : '<p class="empty">You don’t manage any active clubs.</p>'}
    </div>
    ${user.admin ? GmailAlerts.panel() : ""}`;
}

function openHourAlertSettings(id){
  const eligible = eligibleAlertClubs(currentUser());
  const selected = id ? eligible.filter(club=>club.id===id) : eligible;
  if (!selected.length) return;
  const club = id ? selected[0] : null;
  const maximum = Math.min(...selected.map(club=>club.req.hours));
  openModal(`<form class="stack" id="hourAlertsForm" data-club="${esc(id || "")}" data-clubs="${esc(selected.map(club=>club.id).join(","))}" novalidate>
    <h2>${club ? `Low-hours alerts for ${esc(club.name)}` : "Configure all eligible clubs"}</h2>
    ${club ? "" : `<p>Apply the same alert setting to ${esc(selected.map(club=>club.name).join(", "))}.</p>`}
    ${club ? `<label class="toggle-inline"><input id="cl-alerts" type="checkbox" name="emailAlerts" ${club.req.emailAlerts ? "checked" : ""}> Email members who fall behind</label>` :
      '<div class="field"><label for="cl-mode">Email alerts</label><select id="cl-mode" name="mode" aria-describedby="e-mode"><option value="">Choose a setting</option><option value="on">Turn on for these clubs</option><option value="off">Turn off for these clubs</option></select><span class="ferr" id="e-mode"></span></div>'}
    <div class="field"><label for="cl-gap">Shortfall threshold in hours</label>
      <input id="cl-gap" name="alertGap" type="number" min=".25" max="${maximum}" step=".25"
        value="${esc(club?.req.alertGap ?? "")}" aria-describedby="alert-gap-hint e-alertGap">
      <small id="alert-gap-hint" class="muted">Leave blank to use ${club ? `${fmtH(HourPace.defaultGap(club.req.hours))} hours` : "each club’s default"}. Maximum ${fmtH(maximum)} hours.</small><span id="e-alertGap" class="ferr"></span>
    </div>
    <p class="muted small">Members receive an email, with a private copy to their club owner.</p>
    ${progressRegion(`club-alerts:${id || "all"}`)}
    <p id="hour-alert-error" role="alert" class="formerr" hidden></p>
    <div class="row"><button type="button" class="btn secondary" data-act="close">Cancel</button><button type="submit" class="btn">Save alerts</button></div>
  </form>`,{dismissOnBackdrop:false});
}

function saveHourAlertSettings(form){
  const ids = form.dataset.clubs.split(",").map(asId), eligible = eligibleAlertClubs(currentUser());
  const clubs = ids.map(id=>eligible.find(club=>club.id===id));
  if (!ids.length || clubs.some(club=>!club)) return;
  const text = form.elements.alertGap.value.trim(), threshold = text ? Number(text) : null;
  const maximum = Math.min(...clubs.map(club=>club.req.hours));
  const invalid = form.elements.alertGap.validity.badInput || (text && !(threshold>=.25 && threshold<=maximum && Number.isInteger(threshold*4)));
  if (!showErrors(form,{mode:form.elements.mode && !form.elements.mode.value ? "Choose an alert setting." : "",alertGap:invalid ? "Enter quarter hours up to the smallest selected term goal." : ""})) return;
  const enabled = form.elements.emailAlerts ? form.elements.emailAlerts.checked : form.elements.mode.value === "on";
  const message = form.querySelector("#hour-alert-error");
  message.hidden = true;
  const done = () => { if (form.isConnected) closeModal(); render(); toast("Alert settings saved."); };
  if (DB.live) return runPending(`club-alerts:${form.dataset.club || "all"}`,"Saving alerts…",form.querySelector('[type="submit"]'),
    () => Cloud.workspace("setHourAlertPreferences",{clubIds:ids,enabled,threshold}),done,error => {
      message.textContent = Cloud.friendly(error);
      message.hidden = false;
    });
  for (const club of clubs){
    const {alertGap,...req} = club.req;
    DB.update("clubs",club,{req:{...req,emailAlerts:enabled,...(threshold===null ? {} : {alertGap:threshold})}});
  }
  save(); done();
}
