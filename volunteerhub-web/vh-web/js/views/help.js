"use strict";

function helpView(user) {
  const clubs = clubsOf(user.id).filter(club => !club.archived);
  const hourRoute = clubs.length === 1 ? `club-hours-${clubs[0].id}` : "clubs";
  const canManage = managedClubs(user).some(club => !club.archived) || DB.isVerifiedCoordinator(user);
  const links = (view, label) => `<a href="#${view}" data-act="nav" data-v="${view}">${label}</a>`;
  return `<header class="head"><h1>Help</h1></header>
    <div class="help-layout">
      <section class="help-tour" aria-labelledby="help-tour-title">
        <h2 id="help-tour-title">Get to know Altruit</h2>
        <p>See where to find a shift, track your hours, and manage a club.</p>
        <div><button type="button" class="btn" data-act="tour">Take the tour</button></div>
      </section>
      <div class="help-directory">
        <section class="help-topic">
          <h2>Service hours</h2>
          <p>If an event is missing from your service record, ask the organizer to confirm your attendance. Find their email in the event details.</p>
          <p>For a SchooLinks import, open <strong>Engage → Experience Tracking</strong> and download the <strong>Detailed Report PDF</strong> from your club’s tracker.</p>
          <div class="help-links">${links("hours", "My hours")}${links(hourRoute, "Club service records")}</div>
        </section>
        <section class="help-topic">
          <h2>Shifts and waitlists</h2>
          <p>Cancel an upcoming sign-up or leave a waitlist from your schedule. When a spot opens, eligible volunteers move up in order. If you get a spot, you’ll receive a message in Discussions.</p>
          <div class="help-links">${links("shifts", "My schedule")}${links("news", "Discussions inbox")}</div>
        </section>
        <section class="help-topic">
          <h2>Club membership</h2>
          <p>Ask an officer for the join code. If a code stops working, ask for the current one. Club opportunities appear once you’re a member.</p>
          <div class="help-links">${links("clubs", "My memberships")}${links("club-opportunities", "Club opportunities")}</div>
        </section>
        ${
          canManage
            ? `<section class="help-topic">
          <h2>Managing a club or event</h2>
          <p>Use the event roster for check-in and the club review queue for outside hours. Share changes from Send updates.</p>
          <div class="help-links">${links("events", "Event management")}${reviewClubs(user).length ? links("review-hours", "Review hours") : ""}${links("updates", "Send updates")}</div>
        </section>`
            : ""
        }
      </div>
      <section class="help-utilities">
        <h2>Display and connection</h2>
        <p>Use ${icon("sliders")} <strong>Display settings</strong> to change text size, theme, or contrast.</p>
        <div class="help-links">
          ${DB.live ? '<button type="button" class="linkbtn" data-act="syncDetails">View sync details</button>' : ""}
          ${state.org.contact && !/^events[@.]example\.org$/i.test(state.org.contact.trim()) ? emailLink(state.org.contact) : ""}
        </div>
      </section>
    </div>`;
}
