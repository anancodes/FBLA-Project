/*
 * app.js
 * Starts the app. render() redraws the current screen; shell() builds the header and
 * role-based navigation; the event listeners route clicks, typing, and form submits
 * to the right handler. This file loads last because it uses all the others.
 */
"use strict";

// Resolve Auto here so each stylesheet needs only one dark palette. A change
// to the device theme must leave an explicit light or dark preference intact.
const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const { theme } = state.prefs;
  document.documentElement.dataset.theme =
    theme === "dark" || theme === "light" ? theme : systemTheme.matches ? "dark" : "light";
}
systemTheme.addEventListener?.("change", applyTheme);

function applyPrefs() {
  const root = document.documentElement;
  root.style.fontSize = state.prefs.font + "px";
  document.body.classList.toggle("hc", !!state.prefs.hc);
  applyTheme();
  positionDisplaySettings();
}

function render() {
  applyPrefs();
  const a = document.activeElement,
    fid = a && a.id && a.closest("#app") ? a.id : null;
  const hadAppFocus = a && a.closest("#app"),
    focusDisclosure = hadAppFocus && a.closest("details[id]");
  const focusDisclosureId = focusDisclosure && focusDisclosure.id;
  let sel = null;
  try {
    sel = a && typeof a.selectionStart === "number" ? [a.selectionStart, a.selectionEnd] : null;
  } catch (e) {}
  const u = currentUser();
  if (u && ui.requestedRoute) {
    ui.view = ui.requestedRoute;
    if (!Cloud.loadPhase) ui.requestedRoute = null;
  }
  if (confirmation && (confirmation.userId !== u?.id || confirmation.view !== ui.view))
    closeConfirmation(false);
  if (DB.live && u && !Cloud.loadPhase && Cloud.rosters) Cloud.syncRosters(state.events);
  const previousViewKey = ui.renderKey;
  const csvOption = document.getElementById("csv-organizer-email");
  const includeContact = csvOption?.checked && csvOption.dataset.scope === String(ui.club ?? "");
  const displayWasOpen = Boolean(activeDisplaySettings());
  ui.disclosures.clear();
  if (ui.renderKey)
    document.querySelectorAll("#app details[id]").forEach(el => {
      const key = ui.renderKey + ":" + el.id;
      if (el.open) ui.disclosures.add(key);
      else ui.disclosures.delete(key);
    });
  ui.csv = null;
  // Keep anything typed into a form (live updates from other devices redraw the screen)
  const typed = [...document.querySelectorAll("#app form [id]")]
    .filter(el => !el.dataset.filter && "value" in el && el.form && el.form.id !== ui.justSubmitted)
    .map(el => [el.id, el.type === "checkbox" || el.type === "radio" ? el.checked : el.value]);
  // A late settings snapshot must not erase the reason a submission was rejected.
  const invalid = [...document.querySelectorAll('#app form [aria-invalid="true"][id]')].map(el => el.id);
  const messages = [...document.querySelectorAll("#app form[id] .formerr, #app form .ferr[id]")]
    .filter(el => el.textContent && el.closest("form").id !== ui.justSubmitted)
    .map(el => [el.id, el.closest("form").id, el.textContent]);
  const revealed = [...document.querySelectorAll('.password-control input[type="text"]')].map(
    input => input.id
  );
  if (ui.qrSigningIn && u && !Cloud.pendingProfile) {
    ui.qrSigningIn = false;
    ui.eventRegistrationMode = "account";
    ui.authMode = "join";
    setPageURL("join", true);
  }
  const linkPage = !!ui.invite && ui.authMode === "join";
  // Once shown, keep the guest form stable when Firebase restores a session.
  if (linkPage && ui.eventGuest?.event && !ui.eventRegistrationMode) {
    ui.eventRegistrationMode = eventAccountSelected() ? "account" : "guest";
  }
  $("#app").innerHTML = linkPage ? guestView() : u ? shell(u) : loginView();
  revealed.forEach(id => handlers.togglePassword(id));
  document.body.classList.add("open-agenda");
  document.body.classList.toggle("public-view", !u || linkPage);
  if (u && !linkPage && !ui.qrSigningIn && !ui.tour && !Cloud.loadPhase) setPageURL(ui.view, true);
  const pageTitle = $("#main h1");
  if (pageTitle) {
    pageTitle.id = "page-title";
    pageTitle.tabIndex = -1;
  }
  document.title = pageTitle ? `${pageTitle.textContent} | Altruit` : "Altruit";
  ui.renderKey = u
    ? `${u.id}:${ui.view}`
    : Cloud.pendingProfile
      ? `verify:${Cloud.pendingProfile.id}`
      : `auth:${ui.authMode}`;
  const enteringVerification = Cloud.pendingProfile && ui.renderKey !== previousViewKey;
  const openingWorkspace = DB.live && /^(auth|verify):/.test(previousViewKey || "") && !Cloud.loadPhase;
  if (previousViewKey === ui.renderKey) {
    const option = document.getElementById("csv-organizer-email");
    if (includeContact && option && option.dataset.scope === csvOption.dataset.scope) option.checked = true;
    for (const id of invalid) document.getElementById(id)?.setAttribute("aria-invalid", "true");
    for (const [id, formId, message] of messages) {
      const target = id
        ? document.getElementById(id)
        : document.getElementById(formId)?.querySelector(".formerr");
      if (target && !target.textContent) target.textContent = message;
    }
  }
  const keepDisplayOpen = displayWasOpen && previousViewKey === ui.renderKey;
  if (previousViewKey === ui.renderKey)
    document.querySelectorAll("#app details[id]").forEach(el => {
      if (ui.disclosures.has(`${ui.renderKey}:${el.id}`)) el.open = true;
    });
  typed.forEach(([id, v]) => {
    if (previousViewKey !== ui.renderKey) return;
    const el = document.getElementById(id);
    if (!el) return;
    if (typeof v === "boolean") el.checked = v;
    else el.value = v;
  });
  // Keep an open event pop-up in sync (e.g. it shows "You're signed up" right after signing up).
  const m = $("#modal .modal");
  if (m && ui.ciEvent) {
    const event = eventById(ui.ciEvent);
    if (!event || !u || !canManageEvent(event)) closeModal(false);
    else {
      const hadFocus = m.contains(a);
      const selected = m.querySelector("#wi-user")?.value;
      const exportsOpen = m.querySelector("#record-exports")?.open;
      m.innerHTML = rosterContent(event);
      m.querySelector("h2").id = "modal-title";
      if (selected && m.querySelector("#wi-user")) m.querySelector("#wi-user").value = selected;
      if (exportsOpen) m.querySelector("#record-exports").open = true;
      if (hadFocus) {
        (replacementControl(a, m) || modalControls()[0] || m).focus({ preventScroll: true });
      }
    }
  }

  if (m && ui.modalEvent && !eventById(ui.modalEvent)) closeModal(false);
  if (m && ui.modalEvent && eventById(ui.modalEvent) && u) {
    const hadFocus = m.contains(a);
    const detailsOpen = m.querySelector(".event-details")?.open;
    m.innerHTML = eventPopup(eventById(ui.modalEvent), u);
    if (detailsOpen) m.querySelector(".event-details")?.setAttribute("open", "");
    const title = m.querySelector("h2");
    if (title) title.id = "modal-title";
    if (hadFocus) (replacementControl(a, m) || modalControls()[0] || m).focus();
  }
  if (ui.tour) placeTourCard();
  if (u && ui.view === "news" && previousViewKey !== ui.renderKey) refreshDiscussions();
  if (DB.live && u && !u.toured && !ui.tour && !ui.invite && !ui.requestedRoute && !Cloud.loadPhase) {
    queueMicrotask(maybeStartTour);
  }
  if (keepDisplayOpen) openDisplaySettings();
  syncPendingControls();
  announceReadStatus();
  if ((openingWorkspace || enteringVerification) && pageTitle && !keepDisplayOpen)
    pageTitle.focus({ preventScroll: true });
  else if (fid) {
    const el = document.getElementById(fid);
    if (el) {
      el.focus();
      try {
        if (sel) el.setSelectionRange(sel[0], sel[1]);
      } catch (e) {}
    }
  } else if (hadAppFocus) {
    const disclosure = focusDisclosureId && document.getElementById(focusDisclosureId);
    const target =
      replacementControl(a, $("#app")) ||
      (disclosure && disclosure.querySelector("summary")) ||
      (a.closest("#open-shifts") && $("#search-results"));
    if (target) target.focus({ preventScroll: true });
  }
}

// Navigation. Each menu item is a section; some sections have tabs for related screens,
// so the menu stays short (5–7 items) while every screen is still one click away.
const NAV = [
  ["dashboard", "Home"],
  ["find", "Opportunities"],
  ["shifts", "Schedule & Hours"],
  ["clubs", "Clubs"],
  ["news", "Discussions"],
];
const VIEWS = {
  dashboard: volunteerHome,
  find: vFind,
  "club-opportunities": vFind,
  shifts: vShifts,
  hours: vHours,
  clubs: vMyClubs,
  manage: manageClubsView,
  members: clubMembersView,
  "review-hours": hourReviewView,
  news: discussionsView,
  updates: updatesView,
  "hour-alerts": hourAlertsView,
  profile: vProfile,
  help: helpView,
  events: cEvents,
};
const NAV_ICON = {
  dashboard: "home",
  find: "search",
  shifts: "calendar",
  clubs: "users",
  news: "inbox",
  manage: "shield",
  profile: "users",
};
const THEME_LABEL = { auto: "Auto", light: "Light", dark: "Dark" };
function menuFor(u) {
  const menu = [...NAV];
  if (canCreateClub(u)) menu.push(["manage", "Admin"]);
  menu.push(["profile", "Profile"]);
  return menu;
}
function tabsFor(u, sec) {
  const manager = managedClubs(u).length > 0 || DB.isVerifiedCoordinator(u);
  if (sec === "find")
    return [
      ["find", "Public"],
      ["club-opportunities", "My clubs"],
    ];
  if (sec === "shifts")
    return [
      ["shifts", "Schedule"],
      ["hours", "My hours"],
    ];
  if (sec === "clubs")
    return [
      ["clubs", "Memberships"],
      ...clubsOf(u.id).map(club => [`club-hours-${club.id}`, club.name, club.short]),
    ];
  if (sec === "manage" && manager) {
    const clubs = managedClubs(u);
    const tabs = [
      ["manage", "My clubs"],
      ["events", "Event management", "Events"],
    ];
    if (clubs.length)
      tabs.push([
        "members",
        clubs.every(isOpenClub) ? "Volunteers" : clubs.some(isOpenClub) ? "Members & volunteers" : "Members",
      ]);
    if (reviewClubs(u).length) tabs.push(["review-hours", "Review hours"]);
    return tabs;
  }
  if (sec === "news") {
    const tabs = [["news", "Inbox"]];
    if (canSendUpdates(u)) tabs.push(["updates", "Send updates"]);
    if (u.admin || alertClubs(u).length) tabs.push(["hour-alerts", "Low-hours reminders", "Reminders"]);
    return tabs.length > 1 ? tabs : [];
  }
  return [];
}
function clubHoursRoute(view) {
  return /^club-hours-[1-9]\d*$/.test(view || "");
}
function canonicalWorkspaceView(view) {
  if (["settings", "site-administration"].includes(view)) return "profile";
  if (view === "organizers") return "manage";
  return /^shift-hours-[1-9]\d*$/.test(view || "") ? view.replace(/^shift-/, "club-") : view;
}
function sectionOf(u, view) {
  if (DB.live && Sync.outstanding(["memberships", "clubs"]).length) {
    if (clubHoursRoute(view)) return "clubs";
    if (canCreateClub(u) && ["members", "events", "review-hours"].includes(view)) return "manage";
    if (canCreateClub(u) && ["updates", "hour-alerts"].includes(view)) return "news";
  }
  const sections = menuFor(u).map(n => n[0]);
  if (sections.includes(view)) return view;
  return sections.find(sec => tabsFor(u, sec).some(([v]) => v === view)) || null;
}
function shell(u) {
  ui.view = canonicalWorkspaceView(ui.view);
  if (
    !(VIEWS[ui.view] || clubHoursRoute(ui.view)) ||
    (!sectionOf(u, ui.view) && !["profile", "help"].includes(ui.view))
  )
    ui.view = "dashboard";
  return websiteShell(u);
}

document.addEventListener("click", ev => {
  const panel = activeDisplaySettings();
  if (
    panel &&
    !panel.hasAttribute("popover") &&
    !ev.target.closest("#display-trigger, #display-settings-panel")
  )
    closeDisplaySettings(false);
  document.querySelectorAll("details.overflow-menu[open]").forEach(menu => {
    if (!menu.contains(ev.target)) menu.open = false;
  });
  const el = ev.target.closest("[data-act]");
  if (!el || el.disabled) return;
  if ($("#action-confirmation").open && !el.closest("#action-confirmation")) {
    ev.preventDefault();
    return;
  }
  if (actionBlocked(el)) {
    ev.preventDefault();
    return;
  }
  if (el.tagName === "A" && (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || ev.button !== 0)) return;
  const act = el.dataset.act;
  if (ui.armed && act !== "confirm" && act !== "arm") ui.armed = null;
  if (handlers[act]) {
    if (act !== "overlay") ev.preventDefault();
    handlers[act](el.dataset.v, el.dataset.id, ev);
  }
});

function setFilter(path, value) {
  const keys = path.split("."),
    field = keys.pop();
  let target = ui;
  for (const key of keys) {
    if (!Object.hasOwn(target, key) || typeof target[key] !== "object" || !target[key]) return;
    target = target[key];
  }
  if (Object.hasOwn(target, field)) target[field] = value;
}
document.addEventListener("input", ev => {
  const el = ev.target;
  if (el.dataset.filter && el.type !== "checkbox" && el.tagName === "INPUT" && el.type !== "date") {
    setFilter(el.dataset.filter, el.value);
    render();
  }
});
document.addEventListener("change", ev => {
  const el = ev.target;
  if (el.dataset.filter && (el.tagName === "SELECT" || el.type === "checkbox" || el.type === "date")) {
    let v = el.type === "checkbox" ? el.checked : el.value;
    if (el.dataset.filter === "ciEvent") v = asId(v);
    setFilter(el.dataset.filter, v);
    render();
  }
  if (el.id === "cl-goal-toggle") {
    const fields = el.form.querySelector("#cl-goal-fields");
    fields.hidden = fields.disabled = !el.checked;
    if (el.checked) fields.scrollIntoView({ block: "nearest" });
  }
  if (el.id === "f-nearby") toggleNearby(el.form);
  if (el.name === "recipient" && el.form?.id === "hourRemindersForm") updateReminderCount(el.form);
  if (el.dataset.hours && !el.readOnly) saveAttendanceHours(el);
});

document.addEventListener("submit", ev => {
  const form = ev.target;
  ev.preventDefault();
  if ($("#action-confirmation").open) return;
  if (actionBlocked(form.querySelector('button[type="submit"]'))) return;
  ui.justSubmitted = form.id; // a saved form starts fresh instead of keeping old text
  try {
    handleSubmit(form);
  } finally {
    ui.justSubmitted = null;
  }
});
function handleSubmit(form) {
  if (form.id === "deleteAccountForm") return confirmAccountDeletion(form);
  if (form.id === "verificationCodeForm") {
    const code = form.elements.code.value.trim();
    if (!showErrors(form, { code: /^\d{6}$/.test(code) ? "" : "Enter the six-digit code." })) return;
    return runPending(
      "verify-email",
      "Verifying email…",
      form.querySelector("[type=submit]"),
      () => Cloud.verifyCode(code),
      null,
      error => {
        if (form.isConnected) showErrors(form, { code: Cloud.friendly(error) });
      }
    );
  }
  if (form.id === "loginForm") doLogin(form);
  if (form.id === "signupForm" || form.id === "completeProfileForm") doSignup(form);
  if (form.id === "guestUpgradeForm") doGuestUpgrade(form);
  if (form.id === "resetForm") doReset(form);
  if (form.id === "profileForm") saveProfile(form);
  if (form.id === "changePasswordForm") savePasswordChange(form);
  if (form.id === "findForm") findOpportunities(form);
  if (form.id === "eventForm") saveEventForm(form);
  if (form.id === "annForm") postAnnouncement(form);
  if (form.id === "concernForm") submitConcern(form);
  if (form.id === "joinForm") joinClub(form);
  if (form.id === "logForm") saveHourLog(form);
  if (form.id === "schoolinksForm") previewSchoolinksImport(form);
  if (form.id === "schoolinksReviewForm") importSchoolinksReport(form);
  if (form.id === "declineHourForm") submitHourDecline(form);
  if (form.id === "clubForm" || form.id === "clubGoalForm") saveClub(form);
  if (form.id === "clubCreditForm") saveClubCredit(form);
  if (form.id === "hourRemindersForm") sendHourReminders(form);
  if (form.id === "clubBroadcastForm") saveDiscussion(form);
  if (form.id === "eventGuestForm") saveEventGuest(form);
  if (form.id === "addOfficerForm") addOfficer(form);
  if (form.id === "walkinForm") confirmWalkIn(form);
}

document.addEventListener("keydown", ev => {
  if ($("#action-confirmation").open) return; // native dialog handles focus and Escape
  if (CSS.supports("selector(select:open)") && document.activeElement.closest("select:open")) return;
  if (ev.key === "Tab") return trapModalTab(ev);
  if (ev.key !== "Escape") return;
  if ($("#discard-club")) return handlers.resumeClubSetup();
  if ($("#modal form.club-setup")) return cancelClubSetup();
  if ($("#modal").innerHTML) return closeModal();
  if (activeDisplaySettings()) {
    ev.preventDefault();
    return closeDisplaySettings();
  }
  const disclosure =
    $("#app details.overflow-menu[open]") || document.activeElement.closest("#app details[open]");
  if (disclosure) {
    disclosure.open = false;
    disclosure.querySelector("summary").focus();
    return;
  }
  if (ui.menu && $("#workspace-menu")?.getClientRects().length) {
    handlers.workspaceMenu();
    $("#workspace-menu").focus();
    return;
  }
  if (ui.tour) endTour();
});
$("#action-confirmation").addEventListener("cancel", ev => {
  ev.preventDefault();
  dismissConfirmation();
});

document.addEventListener(
  "beforetoggle",
  ev => {
    if (ev.target.id === "display-settings-panel")
      $("#display-trigger")?.setAttribute("aria-expanded", String(ev.newState === "open"));
  },
  true
);
window.addEventListener("resize", positionDisplaySettings);
window.addEventListener("scroll", positionDisplaySettings, { capture: true, passive: true });

const freshInvite = readInviteFromURL();
const entryRoute = pageFromURL();
const retainedInvite = ["join", "login", "signup", "reset"].includes(entryRoute)
  ? history.state?.eventInvite
  : null;
enterEventLink(freshInvite || retainedInvite || null);
if (freshInvite) setPageURL("join", true);
if (!freshInvite && retainedInvite) ui.qrSigningIn = entryRoute !== "join";
const initialRoute = pageFromURL();
ui.authMode = publicModeFromURL(initialRoute);
ui.requestedRoute = isPublicRoute(initialRoute) ? null : initialRoute;
window.addEventListener("popstate", followPageURL);
window.addEventListener("hashchange", followPageURL);
if (OFFLINE_WORKBOOK && !window.FIREBASE_CONFIG?.apiKey) render();
else Cloud.boot();
if (ui.authMode === "demo") startDemo({ replace: true });
else {
  let resume = null;
  try {
    resume = sessionStorage.getItem("volunteerhub-demo");
  } catch (e) {}
  if ((resume || history.state?.demo) && !ui.invite && !isPublicRoute(initialRoute))
    startDemo({ resume: true });
  else if (Object.hasOwn(PUBLIC_ALIASES, initialRoute)) setPageURL(ui.authMode, true);
}

if (ui.invite?.type === "event" && ui.invite.code) loadGuestEvent();

// Refresh an open schedule after midnight or returning from a sleeping phone.
function refreshServiceDay() {
  const current = serviceTime().slice(0, 10);
  if (current !== TODAY) {
    TODAY = current;
    render();
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshServiceDay();
});
setInterval(() => {
  if (!document.hidden) refreshServiceDay();
}, 60000);
