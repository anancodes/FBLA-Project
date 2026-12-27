# Altruit

[Open Altruit](https://altruit.vercel.app/)

A website that helps nonprofits recruit, organize, and manage volunteers, built for the FBLA Coding & Programming 2026–27 topic, *Serving the Community: Nonprofit Volunteer Management*.

Altruit includes club hour alerts, an email preview, a monthly service breakdown and member hour verification. [Competition evaluation](../../docs/FBLA-REVIEW.md) · [Connecting Gmail and enabling clubs](../../docs/GMAIL-ALERTS.md)

## Accounts

Choose **Create an account** and use a password with at least eight characters, a number and a capital letter. Verify your email to access shared records. The same account supports volunteering and club administration. A site administrator approves organization-wide publishing.

For a one-time event booking, guests follow the organizer's event link or QR code and provide a name and contact email. This adds them to that roster without creating a club membership.

## How to run

From the repository root, run `python -m http.server 4173 --directory volunteerhub-web/vh-web` and open `http://localhost:4173`. Live sign-in needs the Vercel server, Firebase and the production App Check domain. The separately built offline workbook and its fictional credentials are documented in the [repository guide](../../README.md). [Firebase setup](SETUP-FIREBASE.md)

## Features

**Home** shows the next shifts, upcoming club events, hour progress and outstanding verification requests. **Find opportunities** opens the searchable shift list. An optional five-digit ZIP enables approximate distances. A search can use a different ZIP without changing the profile.

**Schedule & Hours** has Schedule and My hours. Schedule includes upcoming commitments, the waitlist and the three most recent shifts. My hours includes verified service, monthly totals and a CSV of the full ledger.

**Profile** holds contact details, password and account controls, and an editable personal service hour goal.

**Clubs** is the member workspace. Join with a code, log outside service and see progress for each membership.

**Admin** shows managed clubs and join codes. Each account can create five active clubs. Helping with another club does not use a slot. Event management groups upcoming and past events by club and opens rosters in a dialog. Members shows service totals and approvals. Managers cannot approve their own claims.

**Discussions** combines announcements and personal notices in the Inbox. Authorized organizers can post updates. Use the contact email on a club or event for individual conversations.

**Accessibility** includes keyboard navigation, adjustable text size, high contrast, light and dark themes, and layouts for phones, tablets and desktops.

Set a term goal in **Admin → My clubs**. Club managers configure and preview alerts in **Discussions → Low-hours alerts**, where site administrators can also connect the sending mailbox.

## Project structure

| File | What it does |
|---|---|
| `index.html` | Page skeleton; loads the stylesheet and scripts in order |
| `css/styles.css` | Base components and layout styles |
| `css/open-agenda.css` | Shared Open agenda design, responsive layouts and accessible themes |
| `css/landing.css` | Scoped public landing and account design |
| `js/website.js` | Website navigation, page URLs and volunteer Home |
| `js/utils.js` | General helpers: dates, times, HTML escaping, CSV |
| `js/zipdata.js` | US ZIP codes with locations, so distance search works offline |
| `js/geo.js` | ZIP lookup, ZIP validation, and distance math |
| `js/data.js` | Constants and the sample (seed) data |
| `js/firebase-config.js` | Public project identifiers for Firebase Authentication and Firestore |
| `js/db.js` | Local demo records and confirmed API changes |
| `js/cloud.js` | Firebase Auth, scoped Firestore reads and authenticated Vercel writes |
| `js/store.js` | App data, saving/loading with localStorage, waitlist logic, query helpers |
| `js/validation.js` | Input validation and error display |
| `js/components.js` | Reusable pieces: calendar, progress, dialogs, messages, CSV export and printing |
| `js/views/auth.js` | Login and create-account screens |
| `js/views/landing.js` | Public landing, public links and demo entry points |
| `js/views/volunteer.js` | Volunteer screens |
| `js/views/coordinator.js` | Event management, roster and volunteer directory |
| `js/views/help.js` | Help screen |
| `js/views/settings.js` | Organization settings (name, home ZIP, description) |
| `js/clubs.js` | Club logic: join codes, hour requirements and progress, logging and approving hours |
| `js/views/clubs.js` | My clubs (members) and Manage clubs (owners and officers) |
| `js/guest.js` | Guest links and QR codes: the welcome screen, invites, sharing, and adding an email later |
| `js/vendor/qrcode.js` | QR code generator by Kazuhiko Arase (MIT License), served from this site |
| `js/views/organizers.js` | Site admin screen for verifying organizers |
| `js/views/news.js` | Announcements screen (post for coordinators, read for volunteers) |
| `js/tour.js` | First-login guided tour |
| `js/actions.js` | What each button does |
| `js/app.js` | Starts the app, draws screens, routes clicks and form submits |

## Other files

| File | What it does |
|---|---|
| `firestore.rules` | Read-only client policy deployed alongside the root index definitions |
| `SETUP-FIREBASE.md` | Step-by-step guide to turning on live mode |

## Credits

- Firebase (Google): accounts and database, loaded from Google's servers in live mode
- Fonts: locally served Public Sans and Bitter (SIL Open Font License; bundled in `fonts/`)
- Landing image: generated temporary placeholder, to be replaced with the team's photo
- Icons: simple line icons drawn for this project (in `js/components.js`)
- QR codes: `qrcode-generator` 1.4.4 by Kazuhiko Arase (MIT License), bundled in `js/vendor/`, license in `licenses/`
- ZIP code locations: from the open-source `zipcodes` package by Sean Pianka (MIT License), github.com/seanpianka/zipcodes
- The original project credits Claude. The current redesign and alert implementation used Codex with Impeccable and UI UX Designer.

## Interface cleanup

See [the change guide](../../docs/UI_CLEANUP.md) and [test instructions](../../tests/README.md).

The selected visual redesign is documented in [Open agenda](../../docs/OPEN_AGENDA.md), with desktop and mobile screenshots.

See [the public landing page](../../docs/PUBLIC_LANDING.md) for the selected one-photo composition, account navigation and image replacement instructions.
