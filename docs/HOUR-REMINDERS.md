# Manual low-hours reminders

Set an hour goal, term dates and a reminder shortfall threshold in **Admin → My clubs**. In **Discussions → Low-hours reminders**, choose a private club, select **Review recipients**, and check who should receive a reminder. **Send reminders** delivers a private notice to each selected member’s Altruit Inbox.

Expected hours rise linearly over the term, from zero on the first day to the full goal on the last. Approved outside hours and checked-in club shifts count. Pending hours are excluded. A member is eligible when their shortfall meets or exceeds the threshold. Halfway through a 20-hour term with a two-hour threshold, a member with eight approved hours qualifies.

The review excludes the sender and the club owner. Sending rechecks the term, management access and recipient eligibility, and limits each member to one reminder per club per day. The recipient sees their approved and expected hours. The review does not expose email addresses. There is no scheduled delivery. The daily Vercel maintenance job only removes expired request counters.
