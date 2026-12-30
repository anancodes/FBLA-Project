# Release the shared workspace

Production uses [Altruit on Vercel](https://altruit.vercel.app/) and the Firebase Spark project `volunteerhub-12975`. The default Firestore database is in `nam5`. No Cloud Storage, Firebase Functions, paid Firestore TTL or project billing upgrade is needed. A static copy can run the demo but cannot serve the authenticated API.

## Before releasing

1. Run `npm ci`, `npm test`, the [emulator and Playwright suites](../../tests/README.md) and `npm run build` with Node 22 at the repository root. Review [data access, costs and the route map](../../docs/SECURITY.md).
2. Use [Firebase Authentication](https://console.firebase.google.com/project/volunteerhub-12975/authentication/providers) with Email/Password enabled. In Settings require at least eight characters, a number and an uppercase letter. Enable email enumeration protection in User actions. Keep `altruit.vercel.app` as an authorized domain. For a new domain update the Auth list, reCAPTCHA domain restriction, and Vercel production origin together.
3. In [Firebase App Check](https://console.firebase.google.com/project/volunteerhub-12975/appcheck/apps) the web app **Altruit Web** uses Fraud Defense (reCAPTCHA Enterprise), a score-based web key restricted to the current and previous Vercel production hostnames and a one-hour token lifetime. Use the same public site key in Vercel. The API requires an App Check token. Review valid production traffic before enforcing App Check for Firebase products themselves. Plan for the [reCAPTCHA free usage limit](https://cloud.google.com/recaptcha/pricing).
4. Use a project-scoped service account. Grant Firestore data access and read-only Firebase Auth user lookup, typically Cloud Datastore User and Firebase Authentication Viewer. Check that token revocation lookups work. Do not grant project ownership to the running application. Protect the GitHub production branch and review changes to the build or server before deploying.
5. Set production variables on Vercel as shown below. Leave the repository root as the project root, use the Other framework preset and the checked-in `vercel.json`. Keep one Vercel function region near the database. The project starts in `iad1`. Check measured latency before changing regions. Avoid sharing production credentials with preview builds.

| Vercel variable | Purpose |
|---|---|
| `NODE_OPTIONS` | `--experimental-require-module` enables the Firebase Admin dependency `jwks-rsa` to load `jose` in the Vercel Node 22 runtime. Preserve it when redeploying. |
| `FIREBASE_PROJECT_ID` | `volunteerhub-12975` |
| `FIREBASE_CLIENT_EMAIL` | Service account client email, server only |
| `FIREBASE_PRIVATE_KEY` | Sensitive PEM from the same service account, literal or escaped line breaks |
| `FIREBASE_APP_CHECK_SITE_KEY` | Public reCAPTCHA Enterprise web key. The build copies only this value into the site |
| `CRON_SECRET` | Sensitive random string with at least 32 bytes of entropy for daily cleanup |
| `ALTRUIT_URL` | Optional exact HTTPS origin override for `VERCEL_PROJECT_PRODUCTION_URL` |

## Firestore rules and indexes

Check the existing data, rules release and indexes before publishing. Direct client writes must be denied. If importing older data, back it up, check schema compatibility and first run `node functions/migrate-workspace.js PROJECT_ID` in a trusted Admin SDK environment. It previews projection and counter updates. The separate `--apply` flag writes data. A new installation needs no migration.

With an authorized Firebase CLI session, run from the repository root.

```sh
firebase firestore:indexes --project volunteerhub-12975
firebase deploy --only firestore:rules,firestore:indexes --project volunteerhub-12975 --non-interactive
```

The equivalent console workflow publishes `volunteerhub-web/vh-web/firestore.rules` under Firestore → Rules, then creates the collection-scoped manual indexes and automatic indexing exemptions from `firestore.indexes.json`. Wait for Enabled on all eight manual indexes. Preserve any indexes unrelated to this release. In a rollback, restore a compatible server and rules version together and keep direct writes denied.

## Production checks

- Push reviewed changes to `main`. Confirm Vercel built the new commit with Node 22, a public App Check key, `public/` and the workspace and maintenance API entry points. A changed environment variable requires a new deployment.
- Confirm that `POST /api/ready` from the production origin without App Check returns 403, a signed browser preflight returns version 1, and unauthorized maintenance returns 401. If both routes fail before the handler starts with `ERR_REQUIRE_ESM`, verify `NODE_OPTIONS` is set in Production and redeploy. Test the signup page, verification and an event link in a second browser. Watch for unverified traffic in App Check. Do not disable attestation to make a smoke test pass.
- Use the approved site administrator’s verified Auth UID to identify their existing `users/{uid}` profile before a project administrator assigns the Boolean `admin` field in Firestore. This grants site-wide access. Sign out and back in. Club owners and officers do not need this privilege.
- If the deployment needs a public organization name or group email for support and CSV exports, configure `settings/org` in the Firebase console with `name`, `zip`, `about` and optional `contact`. A verified volunteer can create up to five active clubs. For private clubs share only the membership code. Only the owner can assign officers by an existing verified email, apart from site administration. Open clubs accept event participation without membership.
- Review Firebase Usage, Google Cloud reCAPTCHA usage and Vercel Usage and notifications. Configure available usage alerts to reach the project owner. A quota can suspend service even when no charges are possible. Leave billing off for the competition. Keep the [offline fallback](../../README.md) available.

[Firebase Admin setup](https://firebase.google.com/docs/admin/setup) · [App Check on web](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) · [Vercel environment variables](https://vercel.com/docs/environment-variables) · [Firebase CLI](https://firebase.google.com/docs/cli)

## Event addresses

Every new event requires a US street address, city, state, and ZIP code. On the hosted site and in the hosted demo, typing a numbered street starts a search after a half-second pause. Only the address query goes to Photon. The organizer’s saved ZIP helps order suggestions locally. A unique street match fills the city, state and ZIP. Ambiguous results require a selection. Manual entry is available before and during lookup and if the provider is unavailable. The offline demo uses sample venues and can also parse pasted addresses.

Both endpoints require App Check in production. Live organizers can make 12 requests per minute per account, with 60 uncached lookups per day for the project. The hosted demo has its own allowance of 8 requests per minute per IP and 30 uncached lookups per day. The demo cannot sign a location for a live event. Server instances cache map results for one hour. A signed match ties street coordinates to the organizer and the selected address. Manually entered addresses use the ZIP center for distance sorting. [Photon usage](https://github.com/komoot/photon#demo-server) · [OpenStreetMap attribution](https://www.openstreetmap.org/copyright)

## Email verification codes

Code delivery is off until both `RESEND_API_KEY` and `VERIFICATION_FROM` are configured in Vercel Production and the site is rebuilt. Keep the key server-only and use a key with sending access. Set the sender to one on a domain verified by Resend. The Firebase service account needs the `firebaseauth.users.sendEmail` permission to generate verification action links. Test delivery and code redemption in a preview deployment with a team-owned account before enabling codes in production. Include Resend as a verification email provider in the privacy notice before activation. [Resend domains](https://resend.com/docs/dashboard/domains/introduction) · [Firebase Auth permission](https://cloud.google.com/identity-platform/docs/reference/rest/v1/accounts/sendOobCode)

The code is valid for ten minutes and five attempts. Resends are limited to one per minute, four per recipient per UTC day, and forty across the site per UTC day. Verification links remain available on the same screen. Firebase applies the verification action and refreshes the session before granting workspace access.
