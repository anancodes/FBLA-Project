/*
 * views/help.js
 * Help screen: role-specific getting-started steps, FAQ, and accessibility tips.
 */
"use strict";

function helpView(u){
  const coord = DB.isVerifiedCoordinator(u) || managedClubs(u).length > 0;
  const steps = coord
    ? [["Post an event","Open Admin → Event management and choose New event. Set the date, time, and how many volunteers you need."],["Watch sign-ups","In Admin → Event management, choose QR code beside an upcoming shift to share its signup link. Choose Roster to see signups."],["Check people in","On event day, open the roster and mark each volunteer present or a no-show."],["Report results","Open a club in Admin and choose Members or Volunteers to download hours."]]
    : [["Set up your profile","Save an optional ZIP code for nearby results."],["Find a shift","Search Opportunities by event, place, or cause."],["Show up","Check in with the coordinator on site. They'll record your hours."],["Track your hours","See your verified hours, and download them for school or club forms."]];
  const faq = coord ? [
    ["Why can't I check people in for a future event?","Check-in opens on the day of the event so no one gets credit for hours they haven't served yet."],
    ["Can I lower the number of volunteers needed?","Yes, as long as the new number isn't below the people already signed up. Contact some volunteers first if you need to."],
    ["How does the waitlist work?","If a shift fills while a volunteer is viewing it, they can join the waitlist. When spots open, eligible volunteers on the waitlist are signed up in order and get an update."],
    ["When does Gmail send an hour alert?","A site admin connects Gmail from Settings. Club owners and officers can configure alerts in Discussions → Low-hours alerts. At 9 a.m. Central each day, verified hours are compared with the share of the term that has elapsed. A shortfall at or above the chosen threshold triggers one email to the volunteer and a private copy to the owner. A later check on pace resets the alert."],
    ["How do I set up a club?","Open Admin, and choose Create a Club. Choose a club type, fill in the details, and review before creating it. For a private club, share the join code with members. Use Club actions → Add officer and enter the volunteer’s account email. Officers can approve hours and run club events, but can't approve their own hours."],
    ["A join code got shared too widely. What do I do?","On the club's page, choose Club actions → New join code. The old code stops working right away; people who already joined stay in the club."],
    ["How do I verify a new organizer?","Site admins see an Organizers screen. Follow its checklist (call the organization at a number you look up yourself and confirm they're a real nonprofit), then choose Verify."],
    ["What happens when I change or delete an event?","Everyone signed up or on the waitlist gets an update in Discussions explaining what changed."],
    ["How do I change the organization name?","Go to Settings and enter your organization's name, home ZIP code, and a short description. They update across the whole site right away."],
    ["What does Verified organizer mean?","VolunteerHub checks an organizer before their public shifts appear in Opportunities. Organization organizers request approval from their Profile."],
    ["What do I do with a reported concern?","Reported concerns appear at the top of Admin. Open the listing, fix or delete it if needed, then choose Mark resolved."],
    ["Can people sign up without an account?","Yes. In Event management, open the event and choose Share to get its sign-up link and QR code. People who use it can sign up for that event without making an account. You can turn the link off at any time; people already signed up stay on the roster."],
  ] : [
    ["Why did my club owner and I receive an hour check-in?","Your club compares approved hours with its term dates and hour goal. If the shortfall reaches the threshold your club set, Gmail sends you a check-in with a private copy to the owner. Open Clubs to see your approved hours and club requirement. Pending hours count after an officer or owner approves them."],
    ["Why can't I sign up for an event?","Opportunities shows open shifts that fit around the shifts you have already booked. If a shift fills while you are viewing its details, you can join its waitlist."],
    ["How does the waitlist work?","If someone cancels, the first person in line gets the spot automatically. You'll see an update in Discussions."],
    ["How do I know an opportunity is real?","Open the shift and choose Organizer and access details to see who posted it and how to reach them. Verified means VolunteerHub checked the organizer. Real listings never ask you to pay, share bank details, or send ID numbers. If something seems off, choose Report a concern."],
    ["How do I join a club like HOSA or NHS?","Ask a club officer or the club owner for the join code. Open Clubs, choose Memberships, enter the code, and choose Join club. If you already belong to a club, start with Join another club."],
    ["How do I import hours from SchooLinks?","Open your club’s service record in Clubs and choose Import SchooLinks hours. In SchooLinks, go to Engage → Experience Tracking, open your club’s tracker and download the Detailed Report PDF. Approved entries count after import. Entries pending school staff approval go to your club’s officers."],
    ["How do I get credit for service I did somewhere else?","In Clubs, open your club’s service record and choose Log outside hours. Add the date, hours, what you did, and your supervisor's email or phone. An officer or the club owner checks with your supervisor and approves it. You can withdraw a pending entry from that service record. You’ll get an update when it’s reviewed."],
    ["Do club event hours count automatically?","If you signed up with your account and belong to the club, confirmed event hours count toward your requirement. Guest service contributes to the club total."],
    ["Can I find shifts near me?","Yes. Add an optional ZIP code to your Profile. Opportunities then offers a ZIP code and distance filter. If you skip location, search for an event, place, or cause."],
    ["When do my hours show up?","Once a coordinator marks you present at the event."],
    ["How do I cancel?","Open Schedule & Hours, choose Cancel sign-up next to the shift, then review the shift and confirm in the dialog. Your spot opens up for someone else."],
    ["Who can see my information?","Your phone number, ZIP code, and emergency contact are shown only to you and verified coordinators. You can delete your account anytime from Profile."],
    ["Can I export my hours?","Open Schedule & Hours, choose My hours, then Download CSV to get a spreadsheet file."],
  ];
  faq.push(["How can I contact someone?","Use the club contact or the organizer email in the event details. Discussions shows announcements and shift updates."]);
  return `<div class="head"><div><h1>Help</h1><p class="muted">How VolunteerHub works for ${coord ? "coordinators" : "volunteers"}.</p></div></div>
  ${DB.live ? '<button class="linkbtn" data-act="syncDetails">View sync details</button>' : ""}
  <section class="steps">${steps.map(([t, d], i) => `<div class="card step"><span class="n">${i+1}</span><h2>${t}</h2><p class="muted small">${d}</p></div>`).join("")}</section>
  <section class="card spread"><div><h2>New here?</h2><p class="muted small">Take a one-minute tour of every screen.</p></div><button class="btn" data-act="tour">Take the tour</button></section>
  <section><h2 style="margin-bottom:10px">Common questions</h2>${faq.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("")}</section>
  <section class="card stack"><h2>Accessibility</h2>
    <p class="muted">Open <b>Display settings</b> in the website navigation to change the <b>text size</b>, switch between <b>light and dark</b> themes, or turn on <b>high contrast</b>. Every action works with a keyboard: <kbd>Tab</kbd> moves between controls, <kbd>Enter</kbd> activates them, and <kbd>Esc</kbd> closes pop-up forms.</p></section>`;
}
