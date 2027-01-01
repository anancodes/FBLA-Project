"use strict";

const TOUR_STEPS = [
  {
    view: "dashboard",
    target: ".pv-greeting",
    title: "Find your first shift",
    text: "Check a shift’s time, location, and age requirements before signing up.",
  },
  {
    view: "find",
    target: "#findForm, #opportunities-empty",
    title: "Find a shift that fits",
    text: "When shifts are available, search by cause or ZIP code. Open a shift to see the details and sign up.",
  },
  {
    view: "shifts",
    target: ".subtabs",
    title: "See your commitments",
    text: "Schedule shows what you signed up for. My hours shows the service an organizer has confirmed and lets you download it.",
  },
  {
    view: "clubs",
    target: "#joinForm",
    title: "Join a private club",
    text: "Enter the code from your club. Open clubs list their shifts in Opportunities. For outside service, submit a record to your private club for confirmation.",
  },
  {
    view: "news",
    target: ".inbox-list",
    title: "Check your inbox",
    text: "This is where you’ll see announcements, shift changes, and reminders your club managers send.",
  },
  {
    view: "manage",
    target: ".head",
    title: "Manage a club",
    text: "Create a private club with a code or an open club with public shifts. The owner adds officers by their Altruit account email.",
  },
  {
    view: "events",
    target: ".admin-events",
    title: "Share shifts and confirm attendance",
    text: "An upcoming event’s QR code opens its signup page. On the day, open Roster to check in volunteers and confirm their time.",
  },
];

function tourAnchor() {
  const target = ui.tour?.steps[ui.tour.i]?.target;
  const anchor = target && $("#main")?.querySelector(target);
  const disclosure = anchor?.closest("details:not([open])");
  if (disclosure) return disclosure;
  return anchor?.getClientRects().length ? anchor : $("#page-title");
}

function placeTourCard() {
  const card = $("#tour-card");
  const anchor = tourAnchor();
  if (!card || !anchor || card.contains(anchor)) return;
  anchor.classList.add("tour-feature");
  anchor.insertAdjacentElement(
    anchor.matches("form,details,.admin-events") ? "beforebegin" : "afterend",
    card
  );
}

function focusTourStep(scroll) {
  const title = $("#tour-title");
  title?.focus({ preventScroll: true });
  if (scroll) $("#tour-card")?.scrollIntoView({ block: "nearest" });
}

function showTourStep(scroll = true) {
  ui.clubDraft = null;
  ui.view = ui.tour.steps[ui.tour.i].view;
  render();
  focusTourStep(scroll);
}

function startTour(firstVisit = false) {
  const user = currentUser();
  if (!user || ui.tour || ui.invite || Cloud.pendingProfile) return;
  closeModal(false);
  ui.menu = false;
  const steps = TOUR_STEPS.filter(step => sectionOf(user, step.view));
  ui.tour = { steps, i: 0, returnView: ui.view, returnFocus: document.activeElement?.dataset.act === "tour" };
  showTourStep(!firstVisit);
}

function tourStep(delta) {
  if (!ui.tour) return;
  const i = ui.tour.i + delta;
  if (i >= ui.tour.steps.length) return endTour();
  ui.tour.i = Math.max(0, i);
  showTourStep();
}

function completeTour() {
  const user = currentUser();
  if (user && !user.toured) {
    // Keep the preference local if the profile update has to wait for a connection.
    user.toured = true;
    try {
      localStorage.setItem("vh-tour:" + user.id, "done");
    } catch {}
    if (DB.live) DB.commit("users", [{ id: user.id, fields: { toured: true } }]).catch(() => {});
    save();
  }
}

function endTour() {
  if (!ui.tour) return;
  const { returnView, returnFocus } = ui.tour;
  completeTour();
  ui.tour = null;
  ui.view = returnView;
  render();
  const target = (returnFocus && $('[data-act="tour"]')) || $("#page-title");
  target?.focus();
}

function hasSeenTour(user) {
  if (user.toured) return true;
  try {
    return Boolean(localStorage.getItem("vh-tour:" + user.id));
  } catch {
    return false;
  }
}

function maybeStartTour() {
  const user = currentUser();
  if (!user || user.guest || ui.tour || ui.invite || ui.view !== "dashboard" || hasSeenTour(user)) return;
  startTour(true);
}

function tourCard() {
  if (!ui.tour) return "";
  const { steps, i } = ui.tour,
    step = steps[i];
  return `<section class="tour" id="tour-card" aria-labelledby="tour-title">
    <h2 id="tour-title" tabindex="-1" aria-describedby="tour-text">${step.title}</h2>
    <p id="tour-text">${step.text}</p>
    <div class="row tour-controls">${i ? '<button type="button" class="btn secondary sm" data-act="tourStep" data-v="-1">Back</button>' : ""}
      <button type="button" class="btn secondary sm" id="tour-next" data-act="tourStep" data-v="1">${i === steps.length - 1 ? "Finish" : "Next"}</button>
      <button type="button" class="linkbtn" data-act="tourEnd">Skip tour</button>
      <span class="tour-step">Step ${i + 1} of ${steps.length}</span></div>
  </section>`;
}
