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
    ${signedIn ? `<span class="public-brand">${LOGO}Altruit</span>` : `<a class="public-brand" href="#home" data-act="authmode" data-v="landing">${LOGO}Altruit</a>`}
    <div class="public-footer-links">${displaySettingsTrigger("linkbtn public-prefs-trigger")}${displaySettingsPanel()}</div>
    </div>${accountDisclaimer()}</footer>`;
}
function landingView(){
  return `<div class="public-site landing-page">
    <a class="pv-skip" href="#main">Skip to content</a>
    <header class="public-header">
      <a class="public-brand" href="#home" data-act="authmode" data-v="landing">${LOGO}Altruit</a>
      <nav aria-label="Account" class="entry-links">
        <a href="#login" data-act="authmode" data-v="login">Sign in</a>
        <a class="btn" href="#signup" data-act="authmode" data-v="signup">Sign up</a>
      </nav>
    </header>
    <main id="main" tabindex="-1">
      <section id="get-started" class="service-hero" tabindex="-1" aria-labelledby="page-title">
        <div class="service-hero-content">
          <h1 id="page-title">Do good close to home.</h1>
          <p>Find a volunteer shift, show up for your community, and keep a record of the hours you served.</p>
          <div class="landing-actions">
            <a class="btn" href="#signup" data-act="authmode" data-v="signup">Create an account</a>
            <a class="service-text-link" href="#how-it-works">How it works</a>
          </div>
        </div>
        <figure class="service-hero-photo">
          <img src="images/trail-volunteers.webp" width="1200" height="800" alt="Two volunteers clearing brush along a trail in Joshua Tree National Park" fetchpriority="high">
          <figcaption>Trail maintenance at Joshua Tree National Park. <a href="https://commons.wikimedia.org/wiki/File:Volunteer_Trail_Work_(54424902055).jpg">Donovan Smith, National Park Service</a>.</figcaption>
        </figure>
      </section>
      <section id="how-it-works" class="service-process" tabindex="-1" aria-labelledby="process-title">
        <h2 id="process-title">From sign-up to verified hours</h2>
        <ol>
          <li><h3>Find a shift</h3><p>Search public opportunities by cause or ZIP code, or browse events from clubs you belong to.</p></li>
          <li><h3>Check in on the day</h3><p>The organizer checks you in and records the hours you served.</p></li>
          <li><h3>Keep your service record</h3><p>See your approved hours, track a personal goal, and download your record when you need it.</p></li>
        </ol>
      </section>
      <section id="schools" class="service-clubs" tabindex="-1" aria-labelledby="service-clubs-title">
        <figure class="service-clubs-photo">
          <img src="images/food-bank-volunteers.webp" width="1440" height="960" alt="Volunteers sorting and packing donations at the Maryland Food Bank" loading="lazy" decoding="async">
          <figcaption>Maryland Food Bank. <a href="https://commons.wikimedia.org/wiki/File:Volunteers_assist_food_bank_DVIDS1099796.jpg">Robert Brazzell, U.S. Coast Guard</a>.</figcaption>
        </figure>
        <div class="service-clubs-content">
          <h2 id="service-clubs-title">Bring your volunteers together.</h2>
          <p>School clubs can run member events, review hours, and track a term goal. Nonprofit organizers can post public shifts, manage sign-ups, and check volunteers in.</p>
          <p>After verifying your email, open <strong>Admin</strong> to create a club or request access to publish public events.</p>
        </div>
      </section>
    </main>${publicFooter()}</div>`;
}
