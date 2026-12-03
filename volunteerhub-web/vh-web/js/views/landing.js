/* Public website and account navigation. */
"use strict";

const PUBLIC_MODES = ["landing", "login", "signup", "reset", "join", "signup-volunteer", "signup-coordinator", "demo-volunteer", "demo-coordinator"];
const PUBLIC_SECTIONS = ["how-it-works", "schools", "get-started"];
function isPublicRoute(route){ return !route || route === "home" || PUBLIC_MODES.includes(route) || PUBLIC_SECTIONS.includes(route); }
function publicModeFromURL(route = pageFromURL()){
  if (!route || route === "home" || PUBLIC_SECTIONS.includes(route)) return "landing";
  return PUBLIC_MODES.includes(route) ? route : "login";
}
function focusPublicPage(){
  const heading = document.getElementById("page-title");
  if (heading) heading.focus({preventScroll:true});
  window.scrollTo(0,0);
}
function navigatePublic(mode){
  if (!PUBLIC_MODES.includes(mode)) return;
  closeModal(false); ui.authMode = mode;
  setPageURL(mode === "landing" ? "home" : mode);
  render(); focusPublicPage();
}
function followPublicURL(){
  if (location.hash === "#main" || location.hash === "#page-title") return;
  const route = pageFromURL(), mode = publicModeFromURL(route);
  if (mode.startsWith("demo-")) return startDemo(mode.slice(5));
  ui.requestedRoute = isPublicRoute(route) ? null : route;
  if (ui.authMode !== mode){ ui.authMode = mode; render(); focusPublicPage(); }
  if (PUBLIC_SECTIONS.includes(route)){
    const section = document.getElementById(route);
    if (section){ section.focus({preventScroll:true}); section.scrollIntoView({block:"start"}); }
  }
}
function publicHeader(landing = false){
  return `<a class="pv-skip" href="#main">Skip to content</a>
    <header class="public-header"><a class="public-brand" href="#home" data-act="authmode" data-v="landing">${LOGO}VolunteerHub</a>
      <nav aria-label="Main navigation"><a href="#how-it-works">How it works</a><a href="#schools">Schools & nonprofits</a><a class="btn nav-login" href="#login" data-act="authmode" data-v="login" ${ui.authMode === "login" ? 'aria-current="page"' : ""}>Sign in</a>${landing ? '<a class="btn nav-create" href="#signup" data-act="authmode" data-v="signup">Create account</a>' : ""}</nav>
    </header>`;
}
function accountDisclaimer(){
  return '<small class="account-disclaimer">(Demo activity is fictional.)</small>';
}
function publicFooter(signedIn = false){
  return `<footer class="public-footer"><div class="public-footer-row">
    ${signedIn ? `<span class="public-brand">${LOGO}VolunteerHub</span>` : `<a class="public-brand" href="#home" data-act="authmode" data-v="landing">${LOGO}VolunteerHub</a>`}
    <div class="public-footer-links">${displaySettingsTrigger("linkbtn public-prefs-trigger")}${displaySettingsPanel()}</div>
    </div>${accountDisclaimer()}</footer>`;
}
function landingView(){
  const orgName = state.org.name && state.org.name !== "Your Organization" ? state.org.name : "";
  return `<div class="public-site landing-page">${publicHeader(true)}
    <main id="main" tabindex="-1">
      <section class="portal-track" aria-labelledby="page-title">
        <div class="portal-stage">
          <div class="portal-film" aria-hidden="true">
            <img src="images/garden-loop.webp" width="910" height="512" fetchpriority="high" alt="">
            <video hidden muted playsinline loop preload="none" aria-hidden="true"></video>
          </div>
          <div class="portal-foreground">
            <div class="portal-copy">
              <h1 id="page-title">Show up for your <em>community.</em></h1>
              <p>Find a shift that fits your life. Bring your school or nonprofit together and keep track of every service hour.</p>
              <div class="landing-actions"><a class="btn portal-signin" href="#login" data-act="authmode" data-v="login">Sign in</a><a class="btn portal-create" href="#signup" data-act="authmode" data-v="signup">Create an account ${icon("arrow")}</a></div>
            </div>
            <div class="portal-caption"><a href="#how-it-works" class="portal-explore"><span aria-hidden="true">↓</span> How it works</a>
              <button class="film-control" type="button" hidden>Pause background</button></div>
          </div>
        </div>
      </section>
      <section id="get-started" class="landing-section role-section" tabindex="-1" aria-labelledby="role-heading">
        <h2 id="role-heading">How would you like to get involved?</h2>
        <div class="role-paths">${rolePath("volunteer")}${rolePath("coordinator")}</div>
      </section>
      <section id="how-it-works" class="landing-section landing-process" tabindex="-1" aria-labelledby="process-title">
        <h2 id="process-title">From your first shift to approved hours.</h2>
        <div class="landing-process-body"><ol class="landing-steps">
          <li>${icon("search")}<h3>Find a shift</h3><p>Search for open shifts by place or cause.</p></li>
          <li>${icon("calendar")}<h3>Make the commitment</h3><p>Sign up from a coordinator's link or QR code. No account needed.</p></li>
          <li>${icon("clipboard")}<h3>Record the service</h3><p>Coordinators record attendance and clubs track approved hours.</p></li>
        </ol>
        </div>
      </section>
      <section id="schools" class="landing-section landing-audiences" tabindex="-1" aria-labelledby="audiences-title"><h2 id="audiences-title">For the people who make service happen.</h2>
        <div><h3>Nonprofits & organizers</h3><p>Post opportunities, manage sign-ups and waitlists, record attendance, and export service reports.</p>
          <h3>Schools & clubs</h3><p>Set a term goal, approve outside service, and send a Gmail check-in when a member falls behind.</p>
          <a class="linkbtn" href="#signup-coordinator" data-act="authmode" data-v="signup-coordinator">Create a coordinator account</a></div>
      </section>
      ${orgName || state.org.about ? `<section class="landing-section landing-org"><h2>${orgName ? esc(orgName) : "Your community"}</h2>${state.org.about ? `<p>${esc(state.org.about)}</p>` : ""}</section>` : ""}
    </main>${publicFooter()}</div>`;
}

function rolePath(role){
  const volunteer = role === "volunteer";
  return `<article class="role-path ${role}">${icon(volunteer ? "calendar" : "users")}
    <h3>${volunteer ? "Volunteer" : "Coordinator"}</h3>
    <p>${volunteer ? "Find local shifts, build your schedule, and see your service hours add up." : "Bring volunteers together, fill shifts, and approve your team’s service hours."}</p>
    <a class="btn role-cta" href="#signup-${role}" data-act="authmode" data-v="signup-${role}">Create a ${role} account ${icon("arrow")}</a>
    <a class="role-demo" href="#demo-${role}" data-act="startDemo" data-v="${role}">Try the ${role} demo</a></article>`;
}

// Demo actions change only the sample displayed in this tab.
const demoCompleted = {volunteer:false,coordinator:false};
function demoTaskLabels(role){
  const volunteer = role === "volunteer", done = demoCompleted[role];
  const status = volunteer ? (done ? "You’re on the schedule · 2 spots left" : "Open for signups · 3 spots left")
    : (done ? "Approved · 2 hours added to Maya’s record" : "Awaiting review · 2 service hours");
  const action = volunteer ? (done ? "Cancel reservation" : "Reserve a spot") : (done ? "Undo approval" : "Approve hours");
  return {status,action};
}
function demoView(role){
  const volunteer = role === "volunteer";
  const {status,action} = demoTaskLabels(role);
  return `<div class="public-site demo-site">${publicHeader()}
    <main id="main" tabindex="-1"><div class="demo-intro"><h1>${volunteer ? "Volunteer" : "Coordinator"} demo</h1>
    <p>${volunteer ? "Try reserving a sample shift in the community garden." : "Review a sample service record and approve the volunteer’s hours."}</p></div>
    <section class="demo-task"><h2>${volunteer ? "Community garden planting" : "Maya Chen’s service record"}</h2>
    <p>${volunteer ? "Saturday · 9–11 a.m. · Community garden" : "Community garden · Prepared planting beds and watered seedlings."}</p>
    <p class="demo-status" role="status">${status}</p><button id="demo-action" class="btn" data-act="sampleTask">${action}</button></section>
    <details class="demo-records"><summary>Explore sample ${volunteer ? "shifts and hours" : "coverage and reports"}</summary>${exampleActivity(role)}</details>
    <div class="row"><a class="btn" href="#signup-${role}" data-act="authmode" data-v="signup-${role}">Create a ${role} account</a><a href="#get-started">Back to account choices</a></div>
    </main>${publicFooter()}</div>`;
}
