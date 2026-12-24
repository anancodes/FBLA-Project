/* Public website and account navigation. */
"use strict";

const PUBLIC_MODES = ["landing", "login", "signup", "reset", "join", "demo"];
// Old links still open the same signup or demo.
const PUBLIC_ALIASES = {"signup-volunteer":"signup", "signup-coordinator":"signup",
  "demo-volunteer":"demo", "demo-coordinator":"demo"};
const PUBLIC_SECTIONS = ["how-it-works", "schools", "get-started"];
function isPublicRoute(route){ return !route || route === "home" || PUBLIC_MODES.includes(route) || Object.hasOwn(PUBLIC_ALIASES, route) || PUBLIC_SECTIONS.includes(route); }
function publicModeFromURL(route = pageFromURL()){
  if (!route || route === "home" || PUBLIC_SECTIONS.includes(route)) return "landing";
  return Object.hasOwn(PUBLIC_ALIASES, route) ? PUBLIC_ALIASES[route] : PUBLIC_MODES.includes(route) ? route : "login";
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
  if (mode === "demo") return startDemo({replace:true});
  if (history.state?.demo && !isPublicRoute(route)){
    ui.requestedRoute = route;
    return startDemo({resume:true});
  }
  if (Object.hasOwn(PUBLIC_ALIASES, route)) setPageURL(mode, true);
  ui.requestedRoute = isPublicRoute(route) ? null : route;
  if (ui.authMode !== mode){ ui.authMode = mode; render(); focusPublicPage(); }
  if (PUBLIC_SECTIONS.includes(route)){
    const section = document.getElementById(route);
    if (section){ section.focus({preventScroll:true}); section.scrollIntoView({block:"start"}); }
  }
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
  const org = state.org;
  const showOrg = org.about || (org.name && org.name !== "Your Organization");
  return `<div class="public-site landing-page">
    <a class="pv-skip" href="#main">Skip to content</a>
    <header class="public-header">
      <a class="public-brand" href="#home" data-act="authmode" data-v="landing">${LOGO}VolunteerHub</a>
      <nav aria-label="Account" class="entry-links">
        <a href="#login" data-act="authmode" data-v="login">Sign in</a>
        <a class="btn" href="#signup" data-act="authmode" data-v="signup">Sign up</a>
      </nav>
    </header>
    <main id="main" tabindex="-1">
      <section id="get-started" class="service-hero" tabindex="-1" aria-labelledby="page-title">
        <div class="service-hero-content">
          <h1 id="page-title">Find a shift. Make it count.</h1>
          <p>Volunteer with local nonprofits, organize shifts for your club, and keep verified service hours in one place.</p>
          <div class="landing-actions"><a class="btn" href="#signup" data-act="authmode" data-v="signup">Create an account</a></div>
        </div>
        <figure class="service-hero-photo">
          <img src="images/food-bank-volunteers.webp" width="1440" height="960" alt="Volunteers packing boxes at the Maryland Food Bank" fetchpriority="high">
          <figcaption>Maryland Food Bank. <a href="https://commons.wikimedia.org/wiki/File:Volunteers_assist_food_bank_DVIDS1099796.jpg">Photo by Robert Brazzell, U.S. Coast Guard</a>.</figcaption>
        </figure>
      </section>
      <section id="how-it-works" class="service-process" tabindex="-1" aria-labelledby="process-title">
        <h2 id="process-title">From sign-up to verified hours</h2>
        <ol>
          <li><h3>Choose a shift</h3><p>Find an opportunity that fits your schedule, or use an organizer’s event link to sign up as a guest.</p></li>
          <li><h3>Check in</h3><p>Organizers manage the roster and record who attended.</p></li>
          <li><h3>Track your hours</h3><p>Volunteers can see approved service. Club members can track it against a term goal.</p></li>
        </ol>
        <p id="schools" tabindex="-1" class="service-organizers"><strong>Organizing for a nonprofit?</strong> Create an account, verify your email, and request publishing access from your profile.</p>
      </section>
      ${showOrg ? `<section class="service-org"><h2>${esc(org.name === "Your Organization" ? "Your community" : org.name)}</h2>${org.about ? `<p>${esc(org.about)}</p>` : ""}</section>` : ""}
    </main>${publicFooter()}</div>`;
}
