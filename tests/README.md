# Testing Altruit

Run these commands at the repository root with Node 22. The server uses the root lockfile. Browser and Firebase test tooling live outside the deployed application.

```sh
npm ci
npm run check
npm run build
npm install --prefix /tmp/volunteerhub-tools --no-save --package-lock=false \
  firebase-tools@14 firebase@11 @firebase/rules-unit-testing@4 playwright axe-core
export NODE_PATH=/tmp/volunteerhub-tools/node_modules
export PATH="$NODE_PATH/.bin:$PATH"
export AXE_CORE_PATH="$NODE_PATH/axe-core/axe.min.js"
export BROWSER_PATH=/usr/bin/chromium
```

If Chromium is unavailable, run `playwright install chromium` and unset `BROWSER_PATH`. A build without an App Check key supports demo testing. Never copy production credentials into these tests.

Use the latest Node 22 patch (22.13 or newer). `npm run check` runs ESLint, Prettier verification and the unit suite. Run `npm run format` to format maintained JavaScript and CSS. The [code and field guide](../docs/CODEBASE.md) explains the classic browser script scope.

## Browser and accessibility

```sh
node --test --test-concurrency=2 tests/*.browser.cjs
```

These Playwright fixtures serve the app locally with fictional data. They cover account and demo navigation, volunteer and manager workflows, keyboard and dialog focus, mobile and desktop layouts, both themes, reduced motion, CSV exports and axe scans. Loading tests simulate delayed responses, missing configuration, invalid tokens, rate limits and unconfirmed writes.

## Local integration

Use a dedicated emulator project and a current Java runtime. The account tests clear the local demo database. Start each process from the repository root. Use the exported test paths above in the emulator and test shells.

1. Start Firebase with `firebase emulators:start --only auth,firestore --project demo-volunteerhub`.
2. In a second terminal run `node scripts/serve-api.cjs`. This serves the Vercel action handler locally on loopback port 5001.
3. In a third terminal run the suites sequentially.

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8875 \
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
GCLOUD_PROJECT=demo-volunteerhub \
node --test --test-concurrency=1 tests/accounts.emulator.cjs tests/firestore.rules.test.cjs \
  tests/workspace.emulator.cjs
```

The browser exercises registration, verification, recovery, clubs, officer access, guest and signed-in QR flows, comments, service records, announcements and confirmation prompts. Firestore rules and server tests check role boundaries, privacy, transactional caps, duplicate requests, waitlists and removal. Integration tests verify private reminder delivery, recipient selection and retry deduplication without a deployed service.

The loopback test configuration skips App Check only for the demo project with both emulators. Unit tests exercise the production guard with a simulated verifier. Follow the [deployment guide](../volunteerhub-web/vh-web/SETUP-FIREBASE.md) for checks that require the actual domain, App Check provider, indexes or IAM.
