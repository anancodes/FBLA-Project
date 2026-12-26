# Optional low-hours email alerts

A Vercel Hobby cron calls `/api/maintenance` once daily in the 15:00 UTC hour. It always prunes expired request counters. Email delivery runs only with a configured Gmail OAuth client, a connected mailbox and opted-in private clubs. The worker uses the same `js/pace.js` policy as the interface. No Firebase scheduler or storage bucket is required.

## Enable delivery

1. Use an organization-controlled mailbox. Obtain permission to send each volunteer’s service information to that volunteer and the club owner. Enable the Gmail API in the OAuth project, configure the consent screen, and create a web OAuth client. Register exactly `https://fbla-project-zeta.vercel.app/api/gmail`. Check Google's verification requirements for the restricted `gmail.compose` permission. External apps in Testing may have short-lived refresh tokens.
2. Set `GMAIL_CLIENT_ID` and sensitive `GMAIL_CLIENT_SECRET` on Vercel Production. Confirm a strong `CRON_SECRET` is set. Redeploy and check the cron schedule. The API requests only OpenID identity, email and draft composition access. Consent state is single-use and expires after ten minutes. The refresh token stays in server-only `mailPrivate/gmail`.
3. An authorized site administrator can choose **Discussions → Low-hours alerts → Connect Gmail**. Sign into the sending mailbox. A club manager sets the term under **Admin → My clubs** and enables the alert threshold under **Discussions → Low-hours alerts**. Leave alerts off for demonstrations. Demo message previews never send mail.
4. Review the last run and any failures. The worker has a scan allowance of about 3,500 reads plus ledger operations, 250 members and 50 sends per run. A budget stop requires review. Reassess the workload before expanding coverage.

[OAuth web server flow](https://developers.google.com/identity/protocols/oauth2/web-server) · [Gmail draft lifecycle](https://developers.google.com/workspace/gmail/api/guides/drafts) · [Vercel Cron](https://vercel.com/docs/cron-jobs)

## Who receives a check-in

The volunteer receives the email. The club owner receives a blind copy in the same message. The job resolves both addresses from verified, enabled Firebase Authentication accounts and confirms the owner’s membership. If either recipient is unavailable, the job records a missing recipient and checks again on the next run. The person listed on an individual outside-service log supervises that activity only.

The threshold defaults to **2 hours**, capped at the term goal for small requirements. Club managers can enter a custom threshold in quarter-hour increments. Only attended club shifts and approved outside hours within the term count. Personal lifetime goals have no deadline and do not trigger these alerts.

For example, halfway through a 20-hour term, the expected total is 10 hours. A member with 8 approved hours reaches a 2-hour threshold. A member with 8.25 approved hours stays above it. The calculation uses calendar days on the scheduled timezone, starts at zero on the first day and reaches the full goal on the last. A check before or after the term sends nothing.

## Delivery and verification

- A Firestore transaction reserves each member's alert for their current club and term. The worker saves the Gmail draft ID before sending. Retries reuse that draft. A later daily check that finds the member back on pace resets eligibility for a subsequent shortfall.
- Low-hours alerts lists the last check, messages sent, missing recipients, failures and deliveries needing review. If Gmail loses a send acknowledgement or a saved draft disappears, check the sender's Sent folder before intervening. Server-only `hourAlertLedger` records include the club, member, term and draft ID. Disconnecting the mailbox pauses delivery organization-wide.
- To verify real inbox delivery during deployment, use a staging club with two consenting test accounts. Enter a term already in progress, enable a threshold the test volunteer meets, and run the deployed scheduler job once. Confirm both inboxes receive the same message, then repeat the job and check that no additional copy arrives. The emulator suite exercises the same workflow with a simulated Gmail provider. [Vercel Cron management](https://vercel.com/docs/cron-jobs/manage-cron-jobs)
