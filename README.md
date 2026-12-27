# Altruit

Altruit helps nonprofits and school clubs recruit volunteers, schedule shifts, verify service and report hours. The site includes a shared member workspace, club management, event guest sign-up, announcements and scheduled Gmail check-ins. [Competition scorecard and implementation plan](docs/FBLA-REVIEW.md) · [Gmail setup](docs/GMAIL-ALERTS.md)

Vercel builds the production site and API from `main`. [Open Altruit](https://altruit.vercel.app/)

For fictional records, choose **Create an account → Open demo**. [Owner release steps](volunteerhub-web/vh-web/SETUP-FIREBASE.md#before-releasing) · [Security and cost controls](docs/SECURITY.md)

After activation, create an account with your email and password. One account can join shifts, track hours, create clubs, and manage clubs where you have permission. Email verification opens shared records. A site administrator approves requests to publish organization events outside clubs.

## How to run

Open `volunteerhub-web/vh-web/index.html` with your local preview workflow. For consistent font loading, run `python -m http.server 4173 --directory volunteerhub-web/vh-web` from the repository root and visit `http://localhost:4173`.

For the competition’s offline fallback, run `node scripts/build-demo.cjs Altruit-demo.html` and open the file directly. Choose **Create an account → Open demo** to enter one fictional workspace with volunteer and coordinator tools. Sample records are stored on that device. Hosted accounts always use Firebase. [Firebase setup](volunteerhub-web/vh-web/SETUP-FIREBASE.md)

Run `npm ci` and `npm test` with Node 22 at the repository root. `npm run build` generates `public/`. See [test instructions](tests/README.md) for the local API and the Firebase emulators. Only Vercel runs the production API. A static server alone cannot save live changes.

## Why this stack fits the event

Volunteers need to search and join shifts from an ordinary browser, including on phones. Vanilla JavaScript and semantic HTML support native forms, links, focus and browser history. Vercel serves a static interface and a small set of Node.js functions. Self-hosted assets and the optional offline workbook let the sample workspace run without internet access. Firestore provides shared records and atomic changes to live data. Firebase Authentication establishes account identity and server-enforced permissions.

Time passes even when nobody visits the app. A scheduled Node.js function therefore calculates expected club hours independently of the browser. Vercel Cron runs the worker once a day. The browser and worker import the same policy. A private Gmail OAuth credential authorizes the sending account, and a persisted draft ID lets a retry address the same message. [Delivery design and setup](docs/GMAIL-ALERTS.md)

## Features

**Home** shows the next shifts, upcoming club events, hour progress and outstanding verification requests. **Find opportunities** opens the searchable shift list. An optional five-digit ZIP enables approximate distances. A search can use a different ZIP without changing the profile.

**Schedule & Hours** has Schedule and My hours. Schedule includes upcoming commitments, the waitlist and the three most recent shifts. My hours includes verified service, monthly totals and a CSV of the full ledger. Select **Include organizer email** to add the published contact for each club or general event. Missing addresses stay blank.

**Clubs** shows private memberships. Join with a code, log outside service and see progress toward your club’s goal. For open clubs, find the club in **Opportunities** and sign up for a shift directly.

**Admin** lists the clubs you manage. You can create five active clubs, and helping another club does not use a slot. Choose the club type at creation. Private clubs have join codes and outside-hour approvals. Open clubs show checked-in account holders and their hours. Guest service appears in the club total. Upcoming events have a **QR code** button beside **Roster** and **Edit**. The link registers a volunteer for one event without making them a club member. Past events keep their rosters for attendance corrections.

**Discussions** combines announcements and personal notices in the Inbox. Authorized organizers can post updates. Use the contact email on a club or event for individual conversations.

**Accessibility** includes keyboard navigation, adjustable text size, high contrast, light and dark themes, and layouts for phones, tablets and desktops.

Club managers set a term goal in **Admin → My clubs** and configure email delivery in **Discussions → Low-hours alerts**. Site administrators connect the sending mailbox there.

## Project structure

| File | What it does |
|---|---|
| `index.html` | Page skeleton; loads the stylesheet and scripts in order |
| `css/styles.css` | Existing screen styles, with colors defined once as variables |
| `css/open-agenda.css` | Shared Open agenda website design |
| `css/landing.css` | Scoped public landing and account design |
| `js/utils.js` | General helpers: dates, times, HTML escaping, CSV |
| `js/data.js` | Constants and the sample (seed) data |
| `js/store.js` | App data, saving/loading with localStorage, waitlist logic, query helpers |
| `js/validation.js` | Input validation and error display |
| `js/components.js` | Reusable pieces: charts, calendar, tiles, pop-ups, messages, CSV export, printing |
| `js/views/auth.js` | Login and create-account screens |
| `js/views/landing.js` | Public landing, public links and demo entry points |
| `js/views/volunteer.js` | Volunteer screens |
| `js/website.js` | Shared website shell, page URLs and volunteer Home |
| `js/views/coordinator.js` | Event management, roster and volunteer directory |
| `js/views/help.js` | Help screen |
| `js/views/news.js` | Announcements screen (post for coordinators, read for volunteers) |
| `js/tour.js` | First-login guided tour |
| `js/actions.js` | What each button does |
| `js/app.js` | Starts the app, draws screens and routes interaction |
| `js/pace.js`, `js/gmail.js` | Shared pace and message logic, Gmail status and preview UI |
| `api/` | Vercel workspace, Gmail and maintenance entry points |
| `functions/` | Validation, authorization, Firestore transactions, quota checks and optional mail delivery |
| `js/cloud.js`, `js/sync.js` | Auth, attested requests, scoped listeners, pagination and recovery |
| `scripts/build-vercel.cjs` | Copies public files and injects the public reCAPTCHA site key |
| `scripts/build-demo.cjs` (repository root) | Packages the full offline single-file demo |

## Credits

- Public Sans and Source Serif 4 are self-hosted. The SIL Open Font Licenses are in the web application's `fonts/` directory.
- The public page opens with a public-domain photograph of Joshua Tree trail volunteers by Donovan Smith, National Park Service. [Image record](volunteerhub-web/vh-web/images/trail-volunteers.webp.json)
- The organizer section uses a public-domain photograph of Maryland Food Bank volunteers by Robert Brazzell, U.S. Coast Guard. [Image record](volunteerhub-web/vh-web/images/food-bank-volunteers.webp.json)
- Offline locations use Sean Pianka's Zipcodes data. [Project source](https://github.com/seanpianka/Zipcodes) · [Bundled MIT license](volunteerhub-web/vh-web/licenses/zipcodes-MIT.txt)
- The live website uses the Firebase JavaScript SDK. The server uses the Firebase Admin SDK, Zod, and Google Auth Library on Vercel. Locked dependencies are in `package-lock.json`.
- The original project credits Claude. This branch used Codex, Impeccable and UI UX Designer for implementation and review.

## Design assistance in Codex

Impeccable is included as a project skill. Type `$impeccable init` in Codex, then use `$impeccable critique` or `$impeccable distill` with a specific screen. See [the team usage guide](docs/IMPECCABLE.md) for setup, examples, and installation scope.

## Interface cleanup

See [the change guide](docs/UI_CLEANUP.md) for the current navigation, optional location behavior, compact histories, club workflows, and verification. Run the optional checks using [tests/README.md](tests/README.md).
