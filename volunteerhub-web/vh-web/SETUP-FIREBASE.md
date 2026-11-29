# Turning on Live mode (Firebase)

Live mode gives VolunteerHub real accounts and one shared database, so volunteers and coordinators on different devices see the same events and sign-ups. Review the [security and release notes](../../docs/SECURITY.md) before connecting a project that contains real records.

The published configuration uses `volunteerhub-12975`. Its Authentication authorized domains include `anancodes.github.io`. Hosting an installation with a different Firebase project requires the steps below.

## 1. Create the project
1. Go to **console.firebase.google.com** and click **Create a project**.
2. Name it `volunteerhub`. You can turn off Google Analytics. Click **Create project**.

## 2. Turn on email and password sign-in
1. In the left menu, choose **Build → Authentication**, then **Get started**.
2. Under **Sign-in method**, choose **Email/Password**, switch on the first toggle, and click **Save**.
3. Still under **Sign-in method**, click **Add new provider**, choose **Anonymous**, switch it on, and click **Save**. Guest volunteers use this when they open a coordinator's link or QR code. The database rules only accept a guest whose link is still active.
4. Under Authentication **Settings**, require passwords of 15–128 characters, enable email-enumeration protection, and authorize your exact hosting domain. Verify the email confirmation and password reset flows in staging.
5. Register the website for Firebase App Check using reCAPTCHA Enterprise. Add its public site key to `FIREBASE_APP_CHECK_SITE_KEY` and verify requests in staging before enforcing it for Firestore.

## 3. Create the database
1. Choose **Build → Firestore Database**, then **Create database**.
2. Pick a location near you (for example `us-central`) and choose **Start in production mode**.
3. Open the **Rules** tab. Delete what's there, paste the whole `firestore.rules` file from this folder, and click **Publish**.

## 4. Connect the website
1. Click the gear icon, then **Project settings**. Under **Your apps**, click the web icon `</>`.
2. Enter a nickname such as `volunteerhub-web`, leave Hosting unchecked, and click **Register app**.
3. You'll see a `firebaseConfig` block. Copy each value into `js/firebase-config.js`: `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, and `appId`.
4. Commit and push to GitHub. These values are safe to publish, because the rules from step 3 control who can see and change data.

## 5. Make yourself the site admin
1. Open the staging site, click **Create an account**, choose **Coordinator**, select **Send verification email**, and verify the email address.
2. Back in Firebase, open **Firestore Database → Data → users** and click your document (look for your email).
3. Click **Add field**: name `admin`, type **boolean**, value **true**. Then change `verified` to **true**.
4. Refresh the site. You'll see **Site admin** under your name, and the **Settings** and **Organizers** screens.

## 6. Set up your organization
1. In **Settings**, enter the organization's name, home ZIP code, and description. Replace the sample waiver with your own, and have a lawyer review it before real use.
2. Optional: click **Add 6 sample events** to try things out.
3. When other coordinators sign up, verify them in **Organizers** after checking they're real.

## 7. Set up your school clubs
1. Go to **Clubs** and choose **New club** for each club, like HOSA and NHS. Set the hour requirement and term dates.
2. Share each club's join code with its members. Students join from **My clubs**.
3. Next to a student's name, choose **Make officer** so they can approve hours and run club events.

## Connect Gmail for hour alerts

A billing-enabled Firebase project can run daily checks when the website is closed. Deploy the functions, connect the organization mailbox from Settings, then enable an alert threshold for each participating club. [Gmail setup and verification](../../docs/GMAIL-ALERTS.md)

## When rules change
If an update to the site includes a new `firestore.rules`, paste it into **Firestore Database → Rules** again and click **Publish**.

## Guest links and QR codes
Volunteers don't need accounts. A verified coordinator opens **People & clubs → Invite** to create a guest link and QR code, uses **Share** on an event, or uses **Share join link** on a club page. People who open the link enter their name, accept the waiver, and sign up for shifts.
- A guest pass is saved in the browser that opened the link. Guests can add an email and password from **Profile** to sign in on other devices.
- **Make a new link** turns the old link and QR code off. Guests who already joined keep their access. To remove a guest, delete their profile in the Firebase console.
- Guests without an email don't receive Gmail hour alerts.
- Don't turn on anonymous-account **automatic clean-up** (an optional setting for projects upgraded to Identity Platform). It deletes guest sign-ins older than 30 days. Guests who added an email are not affected.

## Good to know
- **Cost:** The browser demo has no hosting-service dependency. Live Firestore use is subject to Firebase quotas, and scheduled Gmail alerts require a billing-enabled project.
- **Competition day:** use the separately packaged offline workbook when an internet connection is unavailable. The online sign-in requires Firebase.
- **Who can see what:** volunteers' phone numbers, ZIP codes, and emergency contacts are visible only to themselves and verified coordinators. Verified coordinators and authorized club managers can mark attendance. Only site admins can verify organizers or change organization settings. `firestore.rules` has the details.

## Account and data synchronization

The hosted client uses Firebase Authentication and Cloud Firestore. Registration creates the email sign-in, then a Firestore transaction reads or creates `users/{uid}`. A second tab or a retried registration keeps the saved role. An interrupted setup resumes at **Finish your profile**. Returning users open their own server-confirmed profile before the app starts any shared collection queries.

Before email verification, both roles can navigate and interact with the original fictional records in memory. Verification refreshes the ID token and opens a new workspace for the authenticated UID. The production account profile and the fictional records have separate lifetimes.

| Area | Firebase access and verification |
| --- | --- |
| Home, Opportunities, My schedule | Public shifts use an explicit null club ID. Membership adds each authorized club’s shifts. Shift registrations supply capacity and attendance. A public event triggers a read of verified public organizers. Booking waits for the required records. |
| Hours & clubs | Volunteers read their own memberships and logs. Club managers also subscribe to their authorized rosters, service records, and join codes. Club creation and code rotation commit related records atomically. |
| Inbox | Members receive general announcements, their targeted announcements, and their personal notices. Verified coordinators can publish announcements. The private member directory is restricted to approved coordinators. |
| Profiles, settings and concerns | An account can read its own profile before verification. Public organization settings can be absent. Profile edits, reports of concerns, and settings edits show success after server acknowledgement. |
| Session changes | Sign-out and role changes dispose old subscriptions and discard protected data. A terminal read error clears the affected records. A fresh authorized subscription is required to restore them. |

Each page tracks its own required subscriptions. A successful empty server result renders the empty state. Pending results show loading feedback. A terminal error or a timed-out read offers retry. **Help → View sync details** lists affected record types and recent Firebase error codes. Retrying reopens only failed or timed-out subscriptions.

The browser logs sanitized request failures and sends a custom `workspace_request_failure` trace to Firebase Performance Monitoring when the SDK is available. Its `failures` metric and `operation`, `collection`, and `code` attributes can be inspected in the project's Performance dashboard. The local history holds at most 20 entries for the current session. User IDs, email addresses and document contents are excluded from the diagnostic fields.

The account browser suite exercises both roles, interrupted profile setup, verification, a shift booking and a returning session against the Auth and Firestore emulators. The rules suite exercises permitted and denied reads and writes. The loading suite exercises a denied initial query, access lost after success, an empty cache, a timeout, and selective retry. The app uses no Realtime Database client.

Guest links use an authorized invite or club code before an anonymous profile can be written. Coordinators subscribe only to the invites they created. The Gmail connector and scheduled hour checks run in Firebase Functions. The emulator tests exercise admin consent, disconnect, both recipients, deduplication, and a retry with a simulated Gmail transport.
