/*
 * views/help.js
 * Help screen: role-specific getting-started steps, FAQ, and accessibility tips.
 */
"use strict";

function helpView(u){
  const coord = DB.isVerifiedCoordinator(u) || managedClubs(u).length > 0;
  const steps = coord
    ? [["Post an event","Open Event management and choose New event. Set the date, time, and how many volunteers you need."],["Watch sign-ups","Open Event management to see how many volunteers have signed up for each shift."],["Check people in","On event day, open Check-in and mark each volunteer present or a no-show."],["Report results","Use Reports to total hours by volunteer, event, month, or cause, then copy the data."]]
    : [["Set up your profile","Add skills for matching recommendations and an optional city for nearby results."],["Find a shift","Search Opportunities by event, place, or cause."],["Show up","Check in with the coordinator on site. They'll record your hours."],["Track your hours","See your verified hours, and download them for school or club forms."]];
  const faq = coord ? [
    ["Why can't I check people in for a future event?","Check-in opens on the day of the event so no one gets credit for hours they haven't served yet."],
    ["Can I lower the number of volunteers needed?","Yes, as long as the new number isn't below the people already signed up. Contact some volunteers first if you need to."],
    ["What does reliability mean?","It's the share of a volunteer's completed shifts they showed up for. No-shows lower it; cancellations don't."],
    ["How do I get report data into Excel?","On Reports, choose Download CSV and open the file in Excel or Google Sheets. Copy works too, if you'd rather paste."],
    ["How does the waitlist work?","If a shift fills while a volunteer is viewing it, they can join the waitlist. When spots open, eligible volunteers on the waitlist are signed up in order and get an update."],
    ["When does Gmail send an hour alert?","A site admin connects Gmail in Settings. A club adviser opens Manage Clubs, chooses the club, and enables email in Edit club. At 9 a.m. Central each day, verified hours are compared with the share of the term that has elapsed. A shortfall at or above the chosen threshold triggers one email to the volunteer and a private copy to the adviser. A later check on pace resets the alert."],
    ["How do I set up a club?","Go to Clubs, open Manage Clubs, and choose Create a Club. Set the hour requirement and term dates, then share the join code with members. To add student officers, choose Make officer next to their name. Officers can approve hours and run club events, but can't approve their own hours."],
    ["A join code got shared too widely. What do I do?","On the club's page, choose New code. The old code stops working right away; people who already joined stay in the club."],
    ["How do I verify a new organizer?","Site admins see an Organizers screen. Follow its checklist (call the organization at a number you look up yourself and confirm they're a real nonprofit), then choose Verify."],
    ["What happens when I change or delete an event?","Everyone signed up or on the waitlist gets an update in Discussions explaining what changed."],
    ["How do I change the organization name?","Go to Settings and enter your organization's name, town, and a short description. They update across the whole site right away."],
    ["What does Verified organizer mean?","VolunteerHub checks an organizer before their public shifts appear in Opportunities. Organization organizers request approval from their Profile."],
    ["What do I do with a reported concern?","Reported concerns appear at the top of Event management → Overview. Open the listing, fix or delete it if needed, then choose Mark resolved."],
    ["Can people sign up without an account?","Yes. In Event management, open the event and choose Share to get its sign-up link and QR code. People who use it can sign up for that event without making an account. You can turn the link off at any time; people already signed up stay on the roster."],
    ["Who can I message in Discussions?","Choose New message to write to a member of a club you belong to or an organizer of an event you're part of. Organization updates go to everyone at once."],
    ["Who sees my announcements?","Choose All volunteers, or pick one event to reach only the people signed up for it or waiting for a spot."],
  ] : [
    ["Why did my adviser and I receive an hour check-in?","Your club compares approved hours with its term dates and hour goal. If the shortfall reaches the threshold your adviser set, Gmail sends you a check-in with a private copy to the adviser. Open Clubs → Memberships to see your pace. Pending hours count after an officer or adviser approves them."],
    ["Why can't I sign up for an event?","Opportunities shows open shifts that fit around the shifts you have already booked. If a shift fills while you are viewing its details, you can join its waitlist."],
    ["How does the waitlist work?","If someone cancels, the first person in line gets the spot automatically. You'll see an update in Discussions."],
    ["How do I know an opportunity is real?","Open the shift and choose Organizer and access details to see who posted it and how to reach them. Verified means VolunteerHub checked the organizer. Real listings never ask you to pay, share bank details, or send ID numbers. If something seems off, choose Report a concern."],
    ["How do I join a club like HOSA or NHS?","Ask a club officer or your adviser for the join code. Open Clubs, choose Memberships, enter the code, and choose Join club. If you already belong to a club, start with Join another club."],
    ["How do I get credit for service I did somewhere else?","In Clubs, open Memberships and choose Log outside hours. Add the date, hours, what you did, and your supervisor's email or phone. An officer or your adviser checks with your supervisor and approves it. You'll get an update either way."],
    ["Do club event hours count automatically?","Yes. When a coordinator checks you in at a club event, those hours count toward that club's requirement right away."],
    ["Can I find shifts near me?","Yes. Add an optional city or town to your Profile. Opportunities then offers a city and distance filter, with approximate city-center distances. If you skip location, search for an event, place, or cause."],
    ["When do my hours show up?","Once a coordinator marks you present at the event."],
    ["How do I cancel?","Open Schedule & Hours, choose Cancel sign-up next to the shift, then review the shift and confirm in the dialog. Your spot opens up for someone else."],
    ["Who can see my information?","Your phone number, city or town, and emergency contact are shown only to you and verified coordinators. You can delete your account anytime from Profile."],
    ["Who can I message in Discussions?","Choose New message to write to a member of one of your clubs or the organizer of an event you signed up for. Announcements from organizers also appear in Discussions."],
    ["Can I export my hours?","Open Schedule & Hours, choose All hours, then Download CSV to get a spreadsheet file."],
  ];
  return `<div class="head"><div><h1>Help</h1><p class="muted">How VolunteerHub works for ${coord ? "coordinators" : "volunteers"}.</p></div></div>
  ${DB.live ? '<button class="linkbtn" data-act="syncDetails">View sync details</button>' : ""}
  <section class="steps">${steps.map(([t, d], i) => `<div class="card step"><span class="n">${i+1}</span><h2>${t}</h2><p class="muted small">${d}</p></div>`).join("")}</section>
  <section class="card spread"><div><h2>New here?</h2><p class="muted small">Take a one-minute tour of every screen.</p></div><button class="btn" data-act="tour">Take the tour</button></section>
  <section><h2 style="margin-bottom:10px">Common questions</h2>${faq.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("")}</section>
  <section class="card stack"><h2>Accessibility</h2>
    <p class="muted">Open <b>Display settings</b> in the website navigation to change the <b>text size</b>, switch between <b>light and dark</b> themes, or turn on <b>high contrast</b>. Every action works with a keyboard: <kbd>Tab</kbd> moves between controls, <kbd>Enter</kbd> activates them, and <kbd>Esc</kbd> closes pop-up forms.</p></section>`;
}
