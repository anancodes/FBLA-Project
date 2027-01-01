# Altruit code and field guide

Use this guide to find the owner of a field before adding another variable or calculation. The exact request shapes live in [schema.js](../functions/schema.js). The [feature contract](SECURITY.md) maps user actions to their API and Firestore permissions.

## Where changes belong

- [index.html](../volunteerhub-web/vh-web/index.html) loads classic scripts in order. Views render a snapshot of the current state. The shared click and submit handlers in `js/app.js` dispatch to `js/actions.js` and the feature modules.
- [store.js](../volunteerhub-web/vh-web/js/store.js) owns browser state. [db.js](../volunteerhub-web/vh-web/js/db.js) separates local demo changes from commits that need the server. [cloud.js](../volunteerhub-web/vh-web/js/cloud.js) supplies identity, App Check and scoped subscriptions. [sync.js](../volunteerhub-web/vh-web/js/sync.js) tracks loading and pagination by feed.
- [runtime.js](../functions/runtime.js) and [guard.js](../functions/guard.js) check the deployment, request and origin. [workspace.js](../functions/workspace.js) loads the authenticated actor. Shared mutations run through server transactions, including [records.js](../functions/records.js) and [workspace-discussions.js](../functions/workspace-discussions.js). Keep client permissions and display logic separate from server authorization.
- Shared calculations belong in [shift-time.js](../volunteerhub-web/vh-web/js/shift-time.js), [input-rules.js](../volunteerhub-web/vh-web/js/input-rules.js), [event-address.js](../volunteerhub-web/vh-web/js/event-address.js), [pace.js](../volunteerhub-web/vh-web/js/pace.js) or [schoolinks-pdf.js](../volunteerhub-web/vh-web/js/schoolinks-pdf.js). The browser and Node use the same implementation. Test both entry points when editing one of these files.

## Fields that need context

| Field or group | Meaning and handling |
|---|---|
| `state`, `ui`, `prefs` | Workspace records, temporary screen state and device preferences, respectively. Never write a live workspace to demo storage. A fresh profile starts empty. |
| `session.userId`, `id`, `userId` | Live account IDs are opaque Firebase strings. Demo users use numbers. Club and event IDs are positive integers. Registration document IDs may be composite strings. |
| `email`, `contactEmail`, `phone`, `contact` | Login identity, optional personal email, private phone and published club contact serve different purposes. The public directory omits personal contact fields. |
| `email_verified`, `verified`, `admin` | Firebase verifies the login email. The profile flag records organizer approval. Site administration is a separate permission. A verified email alone grants no club management rights. |
| `createdBy`, `role`, `activeCount` | A club has one creator and owner. Membership roles are owner, officer and member. The five-club quota counts active clubs the account created. Only the owner may permanently delete a club. |
| `visibility`, `short`, `memberCount` | Public clubs accept event signups without general membership. Private clubs have a join code. The short label is distinct from that secret. The member count tracks club memberships, including officers. |
| `hourGoal`, `req`, `alertGap` | The personal goal is independent of a club's term. A term has a label, start and end dates, an hours target and an optional gap in hours. Managers review and send reminders manually. |
| `clubId`, `postedBy`, `discoverable` | Event affiliation, event creator and server-computed public listing visibility. A guest link grants access to a specific event only. |
| `date`, `start`, `end`, `repeat` | Chicago calendar date and 24-hour wall times. Shifts last at most 12 scheduled hours. Repeat counts additional weekly occurrences. Attendance or a no-show locks the schedule. |
| `address`, `venueName`, `location`, `zip` | Street, city, state and five-character ZIP form the structured address. A venue name is optional. The server builds the display location and keeps leading ZIP zeroes. Legacy events can retain their earlier location. |
| `addressPoint`, `addressProof` | Coordinates may be absent. The server checks the temporary proof before accepting new coordinates. Do not put proofs in persistent event data or logs. |
| `slots`, `registeredCount`, `waitlistCount`, `version` | Capacity, occupied seats, waitlist size and roster revision. Registered, attended and no-show rows hold seats. The server compares version and count on bulk attendance. |
| `status`, `hours`, `serviceEvent` | On a registration, only attended service earns credit. Hours are decimal hours. After club deletion, a service summary preserves personal credit without an active event link. |
| `hourLogs.status`, `source`, `reviewedBy` | Outside service can be pending, approved or rejected. Count only approved hours. Imported PDF status is a report classification and does not independently authenticate the issuer. |
| `totalHours`, `clubTotals.hours` | The club-wide total includes guest attendance. A personal tally requires an account. Corrections use the difference from the previous amount to avoid double counting. |
| `code`, `requestId`, `cursor` | Distinguish event access, membership and account verification codes. A request ID belongs to one operation and its retries. A cursor resumes a scoped page of results. Keep access tokens out of logs. |
| `createdAt`, `updatedAt`, `deletedAt` | Server timestamps describe record history. Service dates and membership dates are separate calendar values. Deferred cleanup may still be running after a deletion receipt is recorded. |

## Keeping the code readable

Run `npm ci` with the current Node 22 release. Run `npm run format` after edits and `npm run check` before a push. The latter checks browser globals in actual load order, server and test code, formatting and unit tests. The [browser, accessibility and emulator suites](../tests/README.md) run separately.

Comment units, ownership, privacy boundaries, compatibility rules and unusual branches close to the code. Keep routine assignments self-explanatory. Leave third-party libraries, generated ZIP and street datasets and editor skill packages out of formatting passes. Rebuild the offline demo when changing load order or asset names.
