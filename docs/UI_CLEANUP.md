# Altruit interface guide

The interface follows the project's [Impeccable](../.agents/skills/impeccable/reference/distill.md), [Frontend Design](../.agents/skills/frontend-design/SKILL.md) and [UI UX Pro Max](../.claude/skills/ui-ux-pro-max/SKILL.md) guidance. Public Sans, Source Serif 4, restrained dividers and labeled actions carry across the member and organizer views.

## Account entry

**Sign up** in the header and **Create an account** in the main page lead to the same form. **Open demo** is an inline link. The form uses persistent labels and a single reading order, with optional fields behind a disclosure. [GitHub](https://github.com/signup) and [GitLab](https://gitlab.com/users/sign_up) were references for signup and existing-account navigation.

## Navigation

**Home** shows the next shifts, upcoming club events, hour progress and outstanding verification requests. **Find opportunities** opens the searchable shift list. An optional five-digit ZIP enables approximate distances. A search can use a different ZIP without changing the profile.

**Schedule & Hours** has Schedule and My hours. Schedule includes upcoming commitments, the waitlist and the three most recent shifts. My hours shows the five most recent verified entries. Expand the service record in place to see all verified shifts and approved outside service. Monthly totals and CSV exports always include the full ledger. Select **Include organizer email** to add the published contact for each club or general event. Missing addresses stay blank.

**Clubs** shows private memberships. Join with a code, log outside service and see progress toward your club’s goal. For open clubs, find the club in **Opportunities** and sign up for a shift directly.

**Admin** lists the clubs you manage. You can create five active clubs, and helping another club does not use a slot. Choose the club type at creation. Private clubs have join codes and outside-hour approvals. You can set a member hour goal and term during setup or add one later. A club has one owner, who can grant officer access by entering the volunteer’s account email. Open clubs show checked-in volunteers with accounts. Checked-in guest hours appear in the club total. When creating an event, enter a numbered street or paste a full US address. Street abbreviations and full forms both work. Check the suggested city, state and ZIP, or fill them in if search misses. Add a venue name if it helps volunteers find the entrance. Upcoming events have a **QR code** button beside **Roster** and **Edit**. The link registers a volunteer for one event without making them a club member. Past events keep their rosters for attendance corrections.

**Discussions** combines announcements and personal notices in the Inbox. Authorized organizers can post updates. Use the contact email on a club or event for individual conversations.

Club creation has three steps for type, details, and review. The first-visit tour highlights controls in place. Use **Skip tour** or Escape to exit and **Take the tour** to replay it.

**Accessibility** includes keyboard navigation, adjustable text size, high contrast, light and dark themes, and layouts for phones, tablets and desktops.

## Review on different devices

1. Open **Create an account → Open demo**. Use the same sample account to try volunteering and managing a club.
2. On a phone, open **More → Admin**. Select a club, open its roster and confirm that attendance and removal actions fit without sideways scrolling. Check-in opens on the event date. Past events still have rosters for attendance corrections.
3. On a tablet, increase the text size and open **My hours → Monthly breakdown**. Compare event and outside service with the total. Check member progress and review a pending log under **Admin → Members**.
4. On a computer, use Tab and Enter to open a roster, then Escape to return to its button. Check both themes and high contrast. Confirm that the event list keeps its selected club and time period.
5. Search near a ZIP that starts with zero. The ZIP saved to Profile should stay unchanged. People with a legacy city can enter their own ZIP.

[Automated checks](../tests/README.md) · [Firebase rollout](../volunteerhub-web/vh-web/SETUP-FIREBASE.md)
