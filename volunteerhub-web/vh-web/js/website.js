/* Open agenda: shared website navigation, display preferences and volunteer Home. */
"use strict";

function pageFromURL(){
  try { const page = decodeURIComponent(location.hash.slice(1)); return page && page !== "main" ? page : null; }
  catch(e){ return null; }
}
function setPageURL(view, replace = false){
  if (location.hash !== `#${view}`) history[replace ? "replaceState" : "pushState"]({view, demo:!!ui.demo && !isPublicRoute(view)},"",`#${view}`);
}
function clearPageURL(){ history.replaceState(null,"",location.pathname + location.search); ui.requestedRoute = null; }
function followPageURL(){
  if (location.hash === "#main" || location.hash === "#page-title") return;
  if (!currentUser()) return followPublicURL();
  const route = pageFromURL();
  if (ui.demo && ["landing","signup","login","reset"].includes(publicModeFromURL(route)) && isPublicRoute(route)){
    ui.authMode = publicModeFromURL(route);
    return Cloud.exitDemo();
  }
  const view = route; if (!view) return;
  if (ui.view === view) return;
  ui.fromHistory = true;
  try { handlers.nav(view); } finally { ui.fromHistory = false; }
}

function websiteShell(u){
  const section = sectionOf(u,ui.view), tabs = section ? tabsFor(u,section) : [];
  const profile = Cloud.previewProfile || u;
  const example = !!Cloud.previewProfile;
  const missing = DB.live ? Sync.outstanding(requiredFeeds(ui.view,u.role)) : [];
  const outstanding = DB.live ? Sync.outstanding() : [];
  const failed = outstanding.filter(feed => Sync.failed(feed));
  const loading = missing.length > 0;
  const menu = menuFor(u);
  const labels = [...menu, ...tabs, ["profile","Profile"], ["help","Help"]];
  const pending = managedClubs(u).reduce((n,c) => n + state.hourLogs.filter(l => l.clubId === c.id && l.status === "pending" && l.userId !== u.id).length,0);
  const pendingOrgs = u.admin ? state.users.filter(x => isOrganizationOrganizer(x) && !x.verified).length : 0;
  const counts = {shifts:userStats(u.id).upcoming.length,clubs:pending,news:unreadCount(u),volunteers:pending+pendingOrgs};
  const countLabel = {shifts:"upcoming shifts",clubs:"hours awaiting review",news:"unread messages",volunteers:"items awaiting review"};
  const status = profile.admin ? "Site admin" : profile.guest ? "Guest pass" : "";
  const home = ui.view === "dashboard";
  let content;
  if (example && ui.view === "dashboard") content = accountOverview(profile);
  else if (example && ui.view === "profile") content = `<header class="head"><h1>Profile</h1></header><section class="card"><h2>${esc(profile.name)}</h2><p>${esc(profile.email)}</p></section>${verificationPanel(profile)}`;
  else if (loading && !["dashboard","find"].includes(ui.view)) content = workspaceLoading(u, labels.find(([view]) => view === ui.view)?.[1] || "Workspace", missing);
  else content = clubHoursRoute(ui.view) ? vClubHours(u,Number(ui.view.slice(11))) : VIEWS[ui.view](u);
  const examples = DB.live && ui.view === "dashboard" ? (state.events.length
    ? `<details class="disclosure" id="community-examples"><summary>Example community activity</summary>${exampleActivity(u.role)}</details>`
    : exampleActivity(u.role)) : "";
  const syncText = !Cloud.online ? "Offline" : failed.length ? "Some records unavailable" : outstanding.length ? "Syncing records" : "Connected";
  const navLink = ([view,label]) => `<a href="#${view}" data-act="nav" data-v="${view}" ${section === view ? 'aria-current="page"' : ""} class="${ui.tour && section === view ? "tour-hl" : ""}">${icon(NAV_ICON[view])}<span>${label}</span>${(!DB.live || !Sync.outstanding(requiredFeeds(view,u.role)).length) && counts[view] ? `<span class="count" aria-label="${counts[view]} ${countLabel[view]}">${counts[view]}</span>` : ""}</a>`;
  return `<div class="shell pv-shell">
    <a class="pv-skip" href="#main">Skip to main content</a>
    <div class="frame pv-frame">
      <aside class="pv-sidebar">
        <div class="pv-brand"><a href="#dashboard" data-act="nav" data-v="dashboard">${LOGO}VolunteerHub</a>${state.org.name !== "Your Organization" ? `<span>${esc(state.org.name)}</span>` : ""}${ui.demo ? `<span>Demo with sample data</span>` : ""}</div>
        <nav class="rail" aria-label="Main">
          ${menu.slice(0,3).map(navLink).join("")}
          <button class="rail-more" type="button" data-act="workspaceMenu" id="workspace-menu" aria-expanded="${Boolean(ui.menu)}" aria-controls="workspace-more-links">More ${icon("chevron")}</button>
          <div class="rail-more-links" id="workspace-more-links">${menu.slice(3).map(navLink).join("")}</div>
        </nav>
        <div class="pv-tools">
          <a class="pv-utility" href="#help" data-act="nav" data-v="help">${icon("help")}<span>Help</span></a>
          ${displaySettingsTrigger("pv-utility", icon("sliders"))}
          ${displaySettingsPanel()}
        </div>
        <div class="pv-sidebar-bottom">
          <div class="pv-account"><div><strong>${esc(profile.name)}</strong>${status ? `<small>${status}</small>` : ""}</div><a class="pv-profile" href="#profile" data-act="nav" data-v="profile">Profile</a></div>
        </div>
      </aside>
      <div class="pv-workspace">
        <main id="main" tabindex="-1"><div class="page pv-page">${!loading && !home ? tourCard(u) : ""}${tabs.length ? `<nav class="subtabs" aria-label="${esc(menu.find(n => n[0] === section)[1])}">${tabs.map(([view,label,short]) => `<a href="#${view}" data-act="nav" data-v="${view}" ${ui.view === view ? 'aria-current="page"' : ""}>${short ? `<span class="subtab-full">${esc(label)}</span><span class="subtab-short">${esc(short)}${label === short ? "" : ` <span class="sr-only">${esc(label)}</span>`}</span>` : esc(label)}${view === "organizers" && !loading && pendingOrgs ? ` <span class="count">${pendingOrgs}</span>` : ""}</a>`).join("")}</nav>` : ""}${example && !["dashboard","profile"].includes(ui.view) ? `<aside class="example-context"><strong>Example workspace</strong><span>Explore as ${esc(u.name)}. Changes here last for this visit.</span><a class="linkbtn" href="#dashboard" data-act="nav" data-v="dashboard">Verify email</a></aside>` : ""}${content}${examples}</div></main>
        <footer class="foot pv-footer"><div class="pv-footer-data">${DB.live || example ? `<span>${profile.guest && !example ? "Guest pass on this browser" : `Signed in as ${esc(profile.email)}`}</span>` : ui.demo ? `<span>Fictional sample records. Changes stay in this browser.</span>${armBtn("resetdemo:sample","Reset sample data","Confirm reset","secondary sm")}` : "<span>Saved in this browser.</span>"}${DB.live ? `<span class="pill ${Cloud.online && !outstanding.length ? "good" : "warn"}" id="sync-status">${syncText}</span>${failed.length && !missing.some(feed => Sync.failed(feed)) ? '<button class="linkbtn" data-act="syncDetails">View sync details</button>' : ""}` : ""}</div><div class="pv-utility-links">${!loading && !example ? '<button data-act="tour">Take the tour</button>' : ""}<button data-act="logout">${ui.demo ? "Exit demo" : "Sign out"}</button></div>${accountDisclaimer()}</footer>
      </div>
    </div>
  </div>`;
}

function displaySettingsTrigger(className, glyph = ""){
  return `<button class="${className}" type="button" id="display-trigger" popovertarget="display-settings-panel" aria-expanded="false" data-act="toggleDisplaySettings">${glyph}<span>Display settings</span></button>`;
}

function displaySettingsPanel(){
  const theme = state.prefs.theme || "auto";
  const visibility = typeof HTMLElement.prototype.showPopover === "function" ? "popover" : "hidden";
  return `<section class="pv-display" id="display-settings-panel" ${visibility} aria-labelledby="display-settings-title">
    <header class="pv-display-head">
      <h2 id="display-settings-title">Display settings</h2>
      <button class="linkbtn" type="button" data-act="closeDisplaySettings">Close</button>
    </header>
    <div class="pv-display-row"><span>Text size</span><span class="seg" role="group" aria-label="Text size"><button data-act="font" data-v="-2" aria-label="A−, smaller text">A−</button><button data-act="font" data-v="2" aria-label="A+, larger text">A+</button></span></div>
    <div class="pv-display-row"><span>Theme</span><span class="seg" role="group" aria-label="Theme">${["auto","light","dark"].map(t => `<button data-act="setTheme" data-v="${t}" aria-pressed="${theme === t}">${THEME_LABEL[t]}</button>`).join("")}</span></div>
    <button class="pv-display-row pv-display-contrast" type="button" data-act="contrast" aria-pressed="${!!state.prefs.hc}"><span>High contrast</span><span class="pv-display-state" aria-hidden="true">${state.prefs.hc ? "On" : "Off"}</span></button>
  </section>`;
}

function activeDisplaySettings(){
  return $("#display-trigger[aria-expanded='true']") ? $("#display-settings-panel") : null;
}

function openDisplaySettings(){
  const panel = $("#display-settings-panel"), trigger = $("#display-trigger");
  if (panel.hasAttribute("popover")) panel.showPopover({source:trigger});
  else { panel.hidden = false; trigger.setAttribute("aria-expanded", "true"); }
  positionDisplaySettings();
}

function positionDisplaySettings(){
  const panel = activeDisplaySettings();
  if (!panel) return;
  const anchor = $("#display-trigger").getBoundingClientRect();
  const {clientWidth, clientHeight} = document.documentElement;
  if (anchor.bottom < 0 || anchor.top > clientHeight) return closeDisplaySettings(false);
  const {offsetWidth, offsetHeight} = panel;
  const edge = 12, gap = 8;
  const fitsBeside = anchor.right + gap + offsetWidth <= clientWidth - edge;
  const above = anchor.bottom + gap + offsetHeight > clientHeight - edge;
  const left = fitsBeside ? anchor.right + gap : anchor.right - offsetWidth;
  const top = fitsBeside ? anchor.top : above ? anchor.top - offsetHeight - gap : anchor.bottom + gap;
  panel.style.left = Math.max(edge, Math.min(left, clientWidth - offsetWidth - edge)) + "px";
  panel.style.top = Math.max(edge, Math.min(top, clientHeight - offsetHeight - edge)) + "px";
}

function closeDisplaySettings(restoreFocus = true){
  const panel = $("#display-settings-panel"), trigger = $("#display-trigger");
  if (panel.hasAttribute("popover")) panel.hidePopover();
  else { panel.hidden = true; trigger.setAttribute("aria-expanded", "false"); }
  if (restoreFocus) trigger.focus();
}

function agendaDate(date){
  const d = parseDate(date);
  return `<time class="pv-event-date" datetime="${date}" aria-label="${esc(fmtDate(date,{weekday:"long",month:"long",day:"numeric"}))}"><span>${d.toLocaleDateString("en-US",{month:"short"})}</span><strong>${d.getDate()}</strong><span>${d.toLocaleDateString("en-US",{weekday:"short"})}</span></time>`;
}
function agendaShift(e, clubName){
  return `<li class="pv-shift">${agendaDate(e.date)}<div class="pv-event-copy"><h3>${esc(e.title)}</h3><p class="pv-event-time">${timeRange(e)}</p><p class="pv-event-place">${esc(e.location)}${clubName ? ` · ${esc(clubName)}` : ""}</p></div><button class="btn secondary" data-act="moreInfo" data-id="${esc(e.id)}" aria-label="View shift: ${esc(e.title)}">View shift</button></li>`;
}
function agendaRecommendation(e,u){
  const registered = myReg(u.id,e.id), clash = findClash(u.id,e);
  const full = spotsLeft(e) <= 0;
  const action = registered ? `<span class="muted small">${registered.status === "waitlist" ? "Waitlisted" : "Signed up"}</span>`
    : clash ? '<span class="muted small">Schedule conflict</span>'
      : `<button class="btn secondary" data-act="${full ? "waitlist" : "signup"}" aria-haspopup="dialog"
        data-id="${esc(e.id)}" aria-label="${full ? "Join waitlist for" : "Sign up for"} ${esc(e.title)}">${full ? "Join waitlist" : "Sign up"}</button>`;
  return `<li class="pv-recommendation">${agendaDate(e.date)}<div class="pv-event-copy"><h3><button class="pv-title-action" data-act="moreInfo" data-id="${esc(e.id)}">${esc(e.title)}</button></h3><p class="pv-event-time">${timeRange(e)}</p><p class="pv-event-place">${esc(e.location)}</p></div>${action}</li>`;
}
function volunteerHome(u){
  const s = userStats(u.id), up = s.upcoming.map(r => eventById(r.eventId)).filter(Boolean).sort(byDate);
  const waiting = types => DB.live ? Sync.outstanding(types) : [];
  const schedule = waiting(requiredFeeds("shifts")), hours = waiting([...requiredFeeds("shifts"),"hourLogs"]);
  const organizers = waiting(["organizers"]);
  const managed = new Set(managedClubs(u).map(club => club.id));
  const joined = new Set(clubsOf(u.id).map(club => club.id));
  const relevant = new Set([...joined, ...managed]);
  const booked = new Set(up.map(event => event.id));
  const clubEvents = state.events.filter(event => relevant.has(event.clubId) && !clubById(event.clubId)?.archived && !eventHasEnded(event) && !booked.has(event.id)).sort(byDate);
  const pending = state.hourLogs.filter(log => relevant.has(log.clubId) && log.status === "pending");
  const ownPending = pending.filter(log => log.userId === u.id);
  const reviews = pending.filter(log => managed.has(log.clubId) && log.userId !== u.id);
  const clubFeeds = waiting(["clubs","memberships","clubEvents"]);
  const verificationFeeds = waiting(["hourLogs","clubHours"]);
  const general = state.events.filter(event => !event.clubId && !eventHasEnded(event) && isVerified(event) && !up.some(shift => shift.id === event.id)).sort(byDate).slice(0,3);
  const recs = state.events.filter(e => canSignUpFor(e,u) && e.skills.some(k => u.skills.includes(k)) && !general.some(event => event.id === e.id)).sort(byDate).slice(0,3);
  const clubList = clubEvents.filter(event => !recs.some(rec => rec.id === event.id));
  return `<header class="pv-greeting"><h1>Welcome back, ${esc(u.name.split(" ")[0])}</h1>${DB.isVerifiedCoordinator(u)
    ? '<a class="btn" href="#overview" data-act="nav" data-v="overview">Manage events</a>'
    : '<a class="btn" href="#find" data-act="nav" data-v="find">Find opportunities</a>'}</header>
    ${tourCard(u)}
    ${u.guest ? `<div class="banner guest-banner"><span class="banner-icon">${icon("clock")}</span><div><b>You're using a guest pass</b><span>It's saved in this browser only. <a class="linkbtn" href="#profile" data-act="nav" data-v="profile">Add an email</a> to keep your hours on any device.</span></div></div>` : ""}
    <div class="pv-home-grid">
      <section class="pv-schedule" aria-labelledby="next-shifts-heading"><div class="pv-section-head"><h2 id="next-shifts-heading">Your next shifts</h2><a class="linkbtn" href="#shifts" data-act="nav" data-v="shifts">View schedule</a></div>
        ${schedule.length ? feedFeedback(schedule) : up.length ? `<ol class="pv-shifts">${up.slice(0,3).map(event => agendaShift(event)).join("")}</ol><p class="pv-scheduled-total">${up.length} upcoming ${up.length === 1 ? "shift" : "shifts"}</p>` : `<div class="pv-empty"><p class="muted">No upcoming shifts.</p></div>`}
      </section>
      <aside class="pv-hours" aria-labelledby="service-heading"><h2 id="service-heading">Verified service</h2>${hours.length ? feedFeedback(hours) : `<p class="pv-hours-total"><strong>${fmtH(s.hours)}</strong> <span>hours</span></p><p class="pv-hours-goal">of your ${HOUR_GOAL}-hour goal</p>${progressMeter(s.hours,HOUR_GOAL,"Service hour goal","progressbar",`${fmtH(s.hours)} of ${HOUR_GOAL} hours`)}`}<a class="linkbtn" href="#hours" data-act="nav" data-v="hours">View my hours</a></aside>
      <section class="pv-recommended" aria-labelledby="general-events-heading">
        <div class="pv-section-head"><h2 id="general-events-heading">Upcoming general events</h2></div>
        ${schedule.length || organizers.length ? feedFeedback([...new Set([...schedule, ...organizers])]) : general.length
          ? `<ul class="pv-recommendations">${general.map(event => agendaRecommendation(event,u)).join("")}</ul>`
          : '<p class="muted">There are no upcoming general events.</p>'}
      </section>
      ${relevant.size ? `<section class="pv-recommended" aria-labelledby="managed-events-heading">
        <div class="pv-section-head"><h2 id="managed-events-heading">Upcoming club events</h2><a href="#clubs" data-act="nav" data-v="clubs">View clubs</a></div>
        ${clubFeeds.length ? feedFeedback(clubFeeds) : clubList.length ? `<ul class="pv-shifts">${clubList.slice(0,5).map(event => agendaShift(event, clubById(event.clubId)?.name)).join("")}</ul>` : `<p class="muted">${clubEvents.length ? "Your other upcoming club events are listed under Recommended for you." : up.some(event => relevant.has(event.clubId)) ? "You're signed up for every upcoming club event." : "There are no upcoming club events."}</p>`}
      </section><section class="pv-recommended" aria-labelledby="managed-hours-heading">
        <div class="pv-section-head"><h2 id="managed-hours-heading">Hours needing verification</h2></div>
        ${verificationFeeds.length ? feedFeedback(verificationFeeds) : `
          ${ownPending.length ? `<h3>Your submitted hours</h3><ul class="home-review-list">${ownPending.slice(0,5).map(log =>
            `<li><a href="#club-hours-${log.clubId}" data-act="nav" data-v="club-hours-${log.clubId}">${esc(log.activity)} · ${esc(clubById(log.clubId)?.name)}</a><span>${fmtH(log.hours)} hours</span></li>`).join("")}</ul>` : ""}
          ${reviews.length ? `<h3>Ready to review</h3><ul class="home-review-list">${reviews.slice(0,5).map(log =>
            `<li><a href="#manage" data-act="manageClub" data-id="${log.clubId}">${esc(log.name)} · ${esc(clubById(log.clubId)?.name)}</a><span>${fmtH(log.hours)} hours</span></li>`).join("")}</ul>` : ""}
          ${!ownPending.length && !reviews.length ? '<p class="muted">There are no hours awaiting verification.</p>' : ""}`}
      </section>` : ""}
      ${!schedule.length && (recs.length || !u.skills.length || organizers.length) ? `<section class="pv-recommended" aria-labelledby="recommendations-heading"><div class="pv-section-head"><h2 id="recommendations-heading">Recommended for you</h2></div>
        ${organizers.length ? feedFeedback(organizers) : recs.length ? `<ul class="pv-recommendations">${recs.map(event => agendaRecommendation(event,u)).join("")}</ul>` : '<a class="linkbtn" href="#profile" data-act="nav" data-v="profile">Add my skills</a>'}
      </section>` : ""}
    </div>`;
}
