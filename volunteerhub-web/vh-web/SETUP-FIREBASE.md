# Turning on Live mode (Firebase)

Live mode gives VolunteerHub real accounts and one shared database, so volunteers and coordinators on different devices see the same events and sign-ups. Review the [security and release notes](../../docs/SECURITY.md) before connecting a project that contains real records.

## Take over the existing project

The published website uses `volunteerhub-12975`. Keep that project to preserve accounts, clubs, hours, and event links. Changing owners requires no edits to `firebase-config.js`.

1. An existing owner opens [Users and permissions](https://console.firebase.google.com/project/volunteerhub-12975/settings/iam), chooses **Add member**, and invites the incoming owner's Google account as **Owner**. If the console directs you to Google Cloud, use [IAM for this project](https://console.cloud.google.com/iam-admin/iam?project=volunteerhub-12975). A school-managed project may require help from its organization administrator.
2. Accept the invitation from the new account. Verify that the project ID matches, **Authentication** and **Firestore Database** open, and **Users and permissions** shows the new account as an owner. Keep the previous owner's access until the handoff is confirmed.
3. Check the Firebase plan and any linked Cloud Billing account separately. Project ownership does not transfer ownership of a payment method. Keep Spark if billing has not been approved. The Firebase Functions in this repository require a billing-enabled project to deploy.
4. For website administration, use a verified VolunteerHub account and follow step 5 below. To release code to the existing project, skip new-project setup and follow [Release the shared workspace](#release-the-shared-workspace).

## Set up a separate installation

Use steps 1–4 only for a separate project, such as a staging environment. Verify that the intended host is listed in Firebase Authentication's authorized domains. The current GitHub Pages host is `anancodes.github.io`.

## 1. Create the project
1. Go to **console.firebase.google.com** and click **Create a project**.
2. Name it `volunteerhub`. You can turn off Google Analytics. Click **Create project**.

## 2. Turn on email and password sign-in
1. In the left menu, choose **Build → Authentication**, then **Get started**.
2. Under **Sign-in method**, choose **Email/Password**, switch on the first toggle, and click **Save**.
3. Still under **Sign-in method**, click **Add new provider**, choose **Anonymous**, switch it on, and click **Save**. Keep this provider enabled on existing installations so saved guest passes can still sign in and upgrade. Event guests book through the workspace function and need no Firebase sign-in.
4. Under Authentication **Settings**, require passwords of 8–128 characters including a capital letter and a number, enable email-enumeration protection, and authorize your exact hosting domain. Verify the email confirmation and password reset flows in staging.
5. Register the website for Firebase App Check using reCAPTCHA Enterprise. Add its public site key to `FIREBASE_APP_CHECK_SITE_KEY` and verify requests in staging before enforcing it for Firestore.

## 3. Create the database
1. Choose **Build → Firestore Database**, then **Create database**.
2. Pick a location near you (for example `us-central`) and choose **Start in production mode**.
3. Open the **Rules** tab. Delete what's there, paste the whole `firestore.rules` file from this folder, and click **Publish**.

## 4. Connect the website
1. Click the gear icon, then **Project settings**. Under **Your apps**, click the web icon `</>`.
2. Enter a nickname such as `volunteerhub-web`, leave Hosting unchecked, and click **Register app**.
3. You'll see a `firebaseConfig` block. Copy each value into `js/firebase-config.js`: `apiKey`, `authDomain`, `projectId`, `messagingSenderId`, and `appId`.
4. Test the matching rules, API and client together before publishing. Only the web app configuration belongs in the frontend. Keep service-account keys, login tokens and OAuth secrets out of the repository.

## 5. Set up an authorized site admin
1. Sign in to VolunteerHub or use **Create an account**. Verify the account's email. Everyone uses the same signup form.
2. An authorized project administrator confirms the intended account's UID under **Authentication → Users** and opens the matching `users/{uid}` document under **Firestore Database → Data**.
3. For the approved site administrator, set `admin` to the boolean `true`. This grants site-wide privileges, including access to private records. Club officers only need a role in their club.
4. Sign in again and confirm **Site admin** and **Settings → Organizers** are visible. Site administration and Google Cloud project ownership are separate permissions.

## 6. Set up your organization
1. In **Settings**, enter the organization's name, home ZIP code, and description. Add a public contact email if volunteers should email the organization about events.
2. Optional: click **Add 6 sample events** to try things out.
3. When other coordinators sign up, verify them in **Organizers** after checking they're real.

## 7. Set up your school clubs
1. In **Admin → Create a Club**, choose **Private** for membership clubs such as HOSA and NHS. Share the join code with members. In **Members**, choose **Make officer** to let a member review hours and manage events.
2. Choose **Open** for events anyone can find in Opportunities. Volunteers sign up for events without joining. The administrator sees attendance and hours under **Volunteers**. Both types allow coordinator invitations. The type is fixed after creation.
3. Enter a public contact email. Volunteers can include this address on their hours CSV. For general events, set the contact in Settings.
4. Under **Event management**, choose **QR code** next to an upcoming event. Test the link from a second browser and verify the registration appears on that event’s roster. A demo link only saves sample signups in the originating browser. Other devices can preview built-in samples.

## Connect Gmail for hour alerts

A billing-enabled Firebase project can run daily checks when the website is closed. Deploy the functions, connect the organization mailbox from Settings, then enable an alert threshold for each participating club. [Gmail setup and verification](../../docs/GMAIL-ALERTS.md)

## When rules change
For this release, coordinate the workspace function, rules and client rollout. Older deployed code may require acceptance fields that new profiles and event bookings omit. Test account creation and guest links in staging before enabling production registration. Confirm the password policy in Firebase Authentication separately.

Use the reviewed rules and index files in Git for a coordinated release. Compare deployed rules before publishing to preserve any changes made in the console.

## Guest links and QR codes
Organizers can share a link and download its QR code from the event details. A guest enters a name and contact email and can add comments. The email is used for event contact. The booking goes on that event’s roster.
- **Turn off this event link** revokes its QR code and link. Existing bookings stay on the roster. Previously printed links that specify an individual event continue to work while the original code is active.
- Club members join with a code under **Clubs**. Advisers can issue a single-use coordinator invitation code, optionally restricted to the recipient’s verified email. Coordinator contact emails are separate from invitations and permissions.
- Legacy guest passes can still upgrade through **Profile** to preserve their shifts and hours. Leave automatic anonymous-account cleanup disabled while members still use saved passes.

## Good to know
- **Cost:** The browser demo has no hosting-service dependency. Live Firestore use is subject to Firebase quotas, and the live workspace functions and scheduled Gmail alerts require a billing-enabled project.
- **Competition day:** use the separately packaged offline workbook when an internet connection is unavailable. The online sign-in requires Firebase.
- **Who can see what:** volunteers' phone numbers, ZIP codes, and emergency contacts are visible only to themselves and verified coordinators. Verified coordinators and authorized club managers can mark attendance. Only site admins can verify organizers or change organization settings. `firestore.rules` has the details.

## Account and data synchronization

The hosted client uses Firebase Authentication, Cloud Firestore, and the `volunteerWorkspace` Cloud Function. Registration creates an email sign-in and one profile at `users/{uid}`. Existing Firebase UIDs, bookings, memberships, and service records are preserved. Previously approved organizer accounts retain their organization-wide publishing permission. New accounts have no account-type field, and club permissions come from each club’s membership. An interrupted setup resumes at **Finish your profile**. The four-club limit counts active clubs a user created. Their quota record initializes from existing clubs on the first creation, archive, or restore after this release.

Before email verification, accounts can navigate and interact with the original fictional records in memory. Verification refreshes the ID token and opens a new workspace for the authenticated UID. The production account profile and the fictional records have separate lifetimes.

| Area | Firebase access and verification |
| --- | --- |
| Home, Opportunities, Schedule & Hours | General shifts use an explicit null club ID. Open-club events and private events use separate queries. The server supplies availability counts, and personal bookings remain readable after a member leaves. Raw registration records are scoped to the registrant and roster managers. |
| Hours and Clubs | Volunteers read their own memberships and logs. Managers subscribe to authorized rosters. Private club managers also load service records and join codes. Club creation and code rotation commit related records atomically. Coordinator credits are approved entries in the existing hour ledger and count toward club goals and verified totals. |
| Discussions | Members receive club announcements while they belong to the club. Organizers can also post updates to an event or the organization. Individual contact uses email. |
| Profiles, settings and concerns | An account can read its own profile before verification. Public organization settings can be absent. Profile edits, reports of concerns, and settings edits show success after server acknowledgement. |
| Session changes | Sign-out and permission changes dispose old subscriptions and discard protected data. A terminal read error clears the affected records. A fresh authorized subscription is required to restore them. |

Each page tracks its own required subscriptions. A successful empty server result renders the empty state. Pending results show loading feedback. A terminal error or a timed-out read offers retry. **Help → View sync details** lists affected record types and recent Firebase error codes. Retrying reopens only failed or timed-out subscriptions.

The browser logs sanitized request failures and sends a custom `workspace_request_failure` trace to Firebase Performance Monitoring when the SDK is available. Its `failures` metric and `operation`, `collection`, and `code` attributes can be inspected in the project's Performance dashboard. The local history holds at most 20 entries for the current session. User IDs, email addresses and document contents are excluded from the diagnostic fields.

The account browser suite exercises unified registration, interrupted profile setup, verification, a shift booking and a returning session against the local Auth, Firestore and Functions emulators. The rules suite exercises permitted and denied reads and writes. The loading suite exercises a denied initial query, access lost after success, an empty cache, a timeout, and selective retry. The app uses no Realtime Database client.

The Gmail connector and scheduled hour checks run in Firebase Functions. The emulator tests exercise admin consent, disconnect, both recipients, deduplication, and a retry with a simulated Gmail transport.


## Release the shared workspace

**Publishing GitHub Pages does not deploy Firebase.** During the handoff the public site offers the demo from Sign up. Live registrations and operations that require the new API wait for App Check and the deployed backend. Existing sign-in uses the existing Firebase project. Keep the current project ID to preserve accounts. [Review costs and security first](../../docs/SECURITY.md).

### Prepare locally

Use Node 22, the locked dependencies and a current Firebase CLI. From the repository root run `npm --prefix functions ci`, `npm --prefix functions run build` and [the local suites](../../tests/README.md). The build copies the shared service-hour policy into the Functions package. The lockfile pins the Firebase database compatibility dependency to a release that supports Node 22. No service account or live keys are required for emulator tests.

### Authorized owner release

1. Verify the intended account and project with `firebase login` and `firebase projects:list`. Confirm IAM, existing data, rules, region, enabled APIs, Firebase Authentication settings and spending alerts before linking billing. Inspect current indexes and previously deployed triggers. A browser client and the Admin SDK have separate permissions.
2. Stage a release using fictional accounts. Register that web app with App Check and reCAPTCHA Enterprise. Configure the web app at `js/firebase-config.js` including the **public** site key. Use the staging project in the CSP Functions origin in `index.html`. Configure `VOLUNTEERHUB_URL` in ignored `functions/.env.PROJECT_ID` to the exact site URL. The default production site is `https://anancodes.github.io/FBLA-Project/volunteerhub-web/vh-web/`. Functions run in `us-central1`. Configure an authorized domain in Auth and an allowed domain in reCAPTCHA. Review other sites on that same origin.
3. Back up production records and save the previous rules, Functions and client revision. Review retention for profile, hour and roster data. For an empty project, skip migration. For an existing workspace, preview the migration using authorized application credentials and `node functions/migrate-workspace.js PROJECT_ID`. It reads the existing profiles, clubs, events, registrations and directory. It adds the legacy coordinator marker, backfills the limited directory, defaults clubs without a visibility setting to private, adds explicit null club IDs on organization events and recomputes capacity. Existing IDs are preserved. Incomplete or mismatched profiles are skipped for the directory and counted for owner review. Separately check for duplicate bookings and legacy registrations whose IDs differ from `{eventId}_{userId}`. Resolve those before release. Check verified organizer projections. Open clubs use `visibility: "public"` without membership codes or requirements. Review any legacy public clubs with members before a cutover. Rotate old codes as needed. Pause writes for the cutover and use `--apply` only after reviewing the dry run. Check the next dry run shows no further updates.
4. Run the following scoped deployments against staging, then against the verified production ID when approved. Review any prompt to delete an existing index or function. Wait for indexes to finish building before enabling the workspace. Avoid duplicate triggers if an older staging release used `registrationCapacity` or `eventUpdates`.

```sh
firebase deploy --project PROJECT_ID --only firestore:indexes
firebase deploy --project PROJECT_ID --only functions:volunteerWorkspace,functions:eventCapacity,functions:eventDeletionCleanup,functions:volunteerDirectory,firestore:rules
```

5. Enable the matching web configuration and App Check public site key on Pages after the backend is ready. The production API rejects missing or invalid App Check tokens immediately. Confirm attestation traffic from legitimate browsers, then enable enforcement on Firestore and other applicable Firebase products. Confirm the required password policy independently in Auth. Verify new accounts, recovery, guest links, registrations from two devices, cancellations, roster privacy, announcements and hour review. Verify club advisers cannot grant themselves hours. Confirm the demo stays local. Review logs for denied legitimate queries and index errors before reopening registration.
6. If tests fail, pause new writes, restore compatible versions together and reconcile any affected records from the backup. Do not loosen rules to make an older client work.

### Optional services

**Storage** is unused. Do not provision a bucket for VolunteerHub. The included Storage rules deny client access, including to former club image paths. No files are deleted by the app.

**Gmail** can stay off. The core deployment excludes the connector and scheduler. Follow [Gmail setup](../../docs/GMAIL-ALERTS.md) separately if the organization approves email. Store `GMAIL_CLIENT_SECRET` in Secret Manager. Use only a dedicated sender mailbox and monitor message quotas and the daily check. Never place credentials in a Pages file.
