# VolunteerHub interface guide

The interface follows the project's [Impeccable](../.agents/skills/impeccable/reference/distill.md), [Frontend Design](../.agents/skills/frontend-design/SKILL.md) and [UI UX Pro Max](../.claude/skills/ui-ux-pro-max/SKILL.md) guidance. Public Sans, Source Serif 4, restrained dividers and labeled actions carry across the member and organizer views.

## Navigation

**Home** shows the next shifts, upcoming club events, hour progress and outstanding verification requests. **Find opportunities** opens the searchable shift list. An optional five-digit ZIP enables approximate distances. A search can use a different ZIP without changing the profile.

**Schedule & Hours** has two tabs. Schedule includes upcoming commitments, the waitlist and the three most recent shifts. My hours includes verified service, monthly totals and a CSV of the full ledger.

**Clubs** is the member workspace. Join with a code, log outside service and see progress for each membership.

**Admin** shows managed clubs and join codes. Each account can create four active clubs. Helping with another club does not use a slot. Event management groups upcoming and past events by club and opens rosters in a dialog. Members shows service totals and approvals. Managers cannot approve their own claims.

**Discussions** combines announcements and personal notices in the Inbox. Authorized organizers can post updates. Use the contact email on a club or event for individual conversations.

**Accessibility** includes keyboard navigation, adjustable text size, high contrast, light and dark themes, and layouts for phones, tablets and desktops.

## Review on different devices

1. Open **Create an account → Open demo**. Use the same sample account to try volunteering and managing a club.
2. On a phone, open **More → Admin**. Select a club, open its roster and confirm that attendance and removal actions fit without sideways scrolling. Check-in opens on the event date. Past events still have rosters for attendance corrections.
3. On a tablet, increase the text size and open **My hours → Monthly breakdown**. Compare event and outside service with the total. Check member progress and review a pending log under **Admin → Members**.
4. On a computer, use Tab and Enter to open a roster, then Escape to return to its button. Check both themes and high contrast. Confirm that the event list keeps its selected club and time period.
5. Search near a ZIP that starts with zero. The ZIP saved to Profile should stay unchanged. People with a legacy city can enter their own ZIP.

[Automated checks](../tests/README.md) · [Firebase rollout](../volunteerhub-web/vh-web/SETUP-FIREBASE.md)
