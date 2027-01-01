/* Public account forms and email verification. */
"use strict";

function profileForm(completing) {
  const pendingSetup =
    !completing &&
    Cloud.enabled &&
    Cloud.workspaceURL() &&
    !window.FIREBASE_EMULATOR &&
    !window.FIREBASE_APP_CHECK_SITE_KEY;
  if (pendingSetup)
    return `<div class="login-card">
    <p class="auth-intro">New accounts will open once the live service is connected.</p>
    <p class="auth-account-link">Already have an account? <a href="#login" data-act="authmode" data-v="login">Sign in</a></p></div>`;
  const heading = completing
    ? '<div><h1 class="auth-title">Finish your profile</h1><p class="auth-intro">Add your contact details to finish.</p></div>'
    : "";
  return `<div class="login-card">${heading}
    <form id="${completing ? "completeProfileForm" : "signupForm"}" class="stack" novalidate>
      <div class="auth-field-pair">
        <div class="field"><label for="su-name">Full name</label><input id="su-name" name="name" autocomplete="name" maxlength="80" required aria-describedby="e-name"><span class="ferr" id="e-name"></span></div>
        ${
          completing
            ? `<p class="small muted">Signed in as ${esc(Cloud.auth.currentUser.email)}</p>`
            : `
        <div class="field"><label for="su-email">Email</label><input id="su-email" name="email" type="email" maxlength="254" autocomplete="email" required aria-describedby="e-email"><span class="ferr" id="e-email"></span></div>`
        }
      </div>
      ${
        completing
          ? ""
          : `<div class="auth-field-pair">
        <div class="field"><label for="su-pass">Password</label><div class="password-control"><input id="su-pass" name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required aria-describedby="password-help e-password"><button type="button" class="password-reveal" data-act="togglePassword" data-v="su-pass" aria-controls="su-pass" aria-label="Show password">Show</button></div><span class="muted small" id="password-help">At least 8 characters, a number, and a capital letter.</span><span class="ferr" id="e-password"></span></div>
        <div class="field"><label for="su-pass2">Confirm password</label><input id="su-pass2" name="confirm" type="password" autocomplete="new-password" minlength="8" maxlength="128" required aria-describedby="e-confirm"><span class="ferr" id="e-confirm"></span></div>
      </div>`
      }
      <details class="disclosure auth-options" id="signup-contact" ${completing ? "open" : ""}><summary>Optional contact details</summary>
      <div class="auth-field-pair">
        <div class="field"><label for="su-phone">Phone <span class="muted">(optional)</span></label><input id="su-phone" name="phone" type="tel" autocomplete="tel" maxlength="30" aria-describedby="e-phone"><span class="ferr" id="e-phone"></span></div>
        ${zipField("su-location")}
      </div></details>
      ${ageConfirmation("su-age")}
      <p class="formerr" role="alert"></p><button class="btn" type="submit">${completing ? "Save profile" : "Create account"}</button>
    </form>
    ${completing ? "" : '<p class="auth-account-link">Already have an account? <a href="#login" data-act="authmode" data-v="login">Sign in</a></p>'}</div>`;
}

function accountHeader() {
  return `<a class="pv-skip" href="#main">Skip to content</a><header class="public-header account-header"><span class="public-brand">${LOGO}Altruit</span><button class="btn secondary" data-act="logout">Sign out</button></header>`;
}

function loginView() {
  const hosted = Cloud.enabled || !OFFLINE_WORKBOOK;
  if (Cloud.auth?.currentUser) {
    const panel = Cloud.needsProfile
      ? profileForm(true)
      : Cloud.pendingProfile
        ? verificationPanel(Cloud.pendingProfile)
        : `<div class="login-card"><h1>Opening your workspace</h1>${loadAccountStatus()}</div>`;
    return `<div class="public-site public-auth auth-entry">${accountHeader()}<main id="main" class="auth-spread auth-single" tabindex="-1">
      <div class="auth-form-panel">${panel}${ui.qrSigningIn ? '<p class="auth-account-link"><a href="#join" data-act="returnQR">Back to event sign-up</a></p>' : ""}</div>
      </main>${publicFooter()}</div>`;
  }
  if (ui.authMode === "landing") return landingView();
  if (ui.authMode === "join") return guestView();
  let panel;
  const signup = ui.authMode === "signup";
  if (signup) panel = profileForm(false);
  else if (ui.authMode === "reset" && hosted)
    panel = `<div class="login-card">
    <div><h1 class="auth-title">Reset your password</h1><p class="auth-intro">We'll email you a link to choose a new password.</p></div>
    <form id="resetForm" class="stack" novalidate>
      <div class="field"><label for="rs-email">Email</label><input id="rs-email" name="email" type="email" maxlength="254" autocomplete="username" required aria-describedby="e-email"><span class="ferr" id="e-email"></span></div>
      <button class="btn" type="submit">Send reset link</button></form>
    <p class="auth-account-link"><a href="#login" data-act="authmode" data-v="login">Back to sign in</a></p></div>`;
  else
    panel = `<div class="login-card">
    <div><h1 class="auth-title">Sign in</h1></div>
    <form id="loginForm" class="stack" novalidate>
      <div class="field"><label for="li-email">Email</label><input id="li-email" name="email" type="email" maxlength="254" autocomplete="username" autocapitalize="none" spellcheck="false" required aria-describedby="li-err"></div>
      <div class="field"><label for="li-pass">Password</label><div class="password-control"><input id="li-pass" name="password" type="password" autocomplete="current-password" maxlength="4096" required aria-describedby="li-err"><button type="button" class="password-reveal" data-act="togglePassword" data-v="li-pass" aria-controls="li-pass" aria-label="Show password">Show</button></div></div>
      <p class="formerr" id="li-err" role="alert"></p><button class="btn auth-submit" type="submit">Sign in</button>
    </form>
    ${hosted ? '<p class="auth-account-link"><a href="#reset" data-act="authmode" data-v="reset">Forgot password?</a></p>' : ""}
    <p class="auth-account-link">New to Altruit? <a href="#signup" data-act="authmode" data-v="signup">Create an account</a></p></div>`;
  return `<div class="public-site public-auth auth-entry"><a class="pv-skip" href="#main">Skip to content</a>
    <header class="public-header auth-masthead"><div class="auth-masthead-inner"><a class="public-brand" href="#home" data-act="authmode" data-v="landing">${LOGO}Altruit</a></div></header>
    <main id="main" class="auth-spread ${signup ? "auth-signup" : "auth-single"}" tabindex="-1">
      ${
        signup
          ? `<header class="auth-signup-intro"><h1 class="auth-title">Create an account</h1>
        <p class="auth-intro">Volunteer, join a club, or organize events with one account.</p>
        <p class="auth-demo">Want to explore first? <a href="#demo" data-act="startDemo">Open demo</a></p></header>`
          : ""
      }
      <div class="auth-form-panel">${loadAccountStatus()}${ui.qrSigningIn ? '<p><a class="linkbtn" href="#join" data-act="returnQR">Back to event sign-up</a></p>' : ""}${panel}</div>
    </main>${publicFooter()}</div>`;
}

function verificationPanel(profile) {
  const uid = profile.id;
  const email = esc(Cloud.verificationUser?.email || profile.email);
  const recovery = profile.guest
    ? '<button type="button" class="linkbtn" data-act="cloudSignOut">Sign out</button>'
    : '<button type="button" class="linkbtn" data-act="restartVerification">Use a different email</button>';
  const codeMode = window.ALTRUIT_EMAIL_CODES && Cloud.verificationLinkUid !== uid;
  const sent = Cloud.verificationSentUid === uid;
  const codeSent = Cloud.verificationCodeUid === uid;
  return `<section class="login-card account-verification${codeMode ? " verification-code-card" : ""}">
    <div><h1 class="auth-title">Verify your email</h1>
    <p>${
      codeMode
        ? codeSent
          ? `Enter the six-digit code sent to <strong>${email}</strong>.`
          : `Get a six-digit code at <strong>${email}</strong>.`
        : sent
          ? `Open the link sent to <strong>${email}</strong>.`
          : `Send a verification link to <strong>${email}</strong>.`
    }</p></div>
    ${
      codeMode
        ? codeSent
          ? `
      <form id="verificationCodeForm" class="stack" novalidate>
        <div class="field"><label for="verification-code">Verification code</label>
          <input id="verification-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required aria-describedby="verification-code-hint e-code">
          <small id="verification-code-hint" class="muted">The code expires after 10 minutes.</small><span id="e-code" class="ferr" role="alert"></span></div>
        <button class="btn" type="submit">Verify email</button>
      </form>
      <div class="verification-recovery"><button type="button" class="linkbtn" data-operation="verify-email" data-act="sendEmailCode">Resend code</button>${recovery}</div>`
          : `<button class="btn" type="button" data-operation="verify-email" data-act="sendEmailCode">Send code</button><div class="verification-recovery">${recovery}</div>`
        : `<div class="row"><button class="btn" data-act="resendVerification">${sent ? "Resend email" : "Send verification email"}</button>
        <button class="btn secondary" data-act="checkVerification">Check verification</button></div><div class="verification-recovery">${recovery}</div>`
    }
    ${codeMode ? '<button type="button" class="linkbtn verification-link" data-act="resendVerification">Use a verification link</button>' : ""}
    </section>`;
}
