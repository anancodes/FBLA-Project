/* Public website and account navigation. */
"use strict";

const PUBLIC_MODES = ["landing", "login", "signup", "reset", "join"];
const PUBLIC_SECTIONS = ["how-it-works", "schools"];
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
            <img src="images/pantry-shift.webp" width="1200" height="900" fetchpriority="high" alt="">
            <video muted playsinline preload="none"></video>
          </div>
          <div class="portal-leaf left" aria-hidden="true"></div><div class="portal-leaf right" aria-hidden="true"></div>
          <div class="portal-foreground">
            <div class="portal-copy">
              <h1 id="page-title">Show up for your <em>community.</em></h1>
              <p>Find a shift that fits your life. Bring your school or nonprofit together and keep track of every service hour.</p>
              <div class="landing-actions"><a class="btn portal-signin" href="#login" data-act="authmode" data-v="login">Sign in</a><a class="btn portal-create" href="#signup" data-act="authmode" data-v="signup">Create an account ${icon("arrow")}</a></div>
            </div>
            <div class="portal-caption"><a href="#how-it-works" class="portal-explore"><span aria-hidden="true">↓</span> How it works</a>
              <span class="portal-rule" aria-hidden="true"></span><span class="portal-location">Community food pantry</span></div>
          </div>
        </div>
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
          <a class="linkbtn" href="#signup" data-act="authmode" data-v="signup">Create a coordinator account</a></div>
      </section>
      ${orgName || state.org.about ? `<section class="landing-section landing-org"><h2>${orgName ? esc(orgName) : "Your community"}</h2>${state.org.about ? `<p>${esc(state.org.about)}</p>` : ""}</section>` : ""}
    </main>${publicFooter()}</div>`;
}
