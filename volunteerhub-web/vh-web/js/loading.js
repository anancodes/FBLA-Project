/* Loading feedback for Firebase reads and user-initiated writes. */
"use strict";

const LOADING_DELAY = 200;
const SLOW_LOADING_DELAY = 8000;
const LOAD_RECOVERY_DELAY = 15000;
const AUTH_RETRY_DELAY = 30000;

const pendingActions = new Map();
const originalButtons = new WeakMap();
let authRetryAt = 0;

function operationKey(button) {
  if (!button) return null;
  if (button.dataset.operation) return button.dataset.operation;
  if (button.type === "submit" && button.form) {
    const { id, dataset } = button.form;
    if (["loginForm", "signupForm", "resetForm", "completeProfileForm", "guestForm"].includes(id))
      return "auth";
    if (id === "verificationCodeForm") return "verify-email";
    if (id === "eventGuestForm") return "event-guest";
    if (id === "guestUpgradeForm") return "guest-upgrade";
    if (id === "joinForm") return "join-club";
    if (id === "clubForm") return dataset.id ? "edit-club" : "create-club";
    if (id === "addOfficerForm") return `add-officer:${dataset.club}`;
    if (["profileForm", "annForm", "concernForm", "logForm"].includes(id)) return id;
    if (id === "deleteAccountForm") return "delete-account";
    if (id === "eventForm") return `event:${dataset.id || "new"}`;
    if (id === "walkinForm") return `attendance:${ui.ciEvent}`;
  }
  const { act, id } = button.dataset;
  if (act === "shareEvent") return `share-event:${id}`;
  if (act === "clubSetupBack" || act === "cancelClubSetup") return "create-club";
  if (act === "eventRegistrationGuest" || act === "eventRegistrationAccount" || act === "qrAccount")
    return "event-guest";
  if (act === "checkVerification" || act === "resendVerification") return "verify-email";
  if (act === "mark" || act === "removeRegistration" || act === "allPresent")
    return `attendance:${ui.ciEvent}`;
  if (act === "signup" || act === "waitlist") return `shift:${id}`;
  if (act === "deleteEvent") return `event:${id}`;
  if (act === "cancelShift") {
    const reg = state.regs.find(r => String(r.id) === id);
    if (reg) return `shift:${reg.eventId}`;
  }
  return null;
}

function sessionActionKey(key) {
  return key === "auth" ? key : `${state.session.userId}:${key}`;
}

function actionBlocked(button) {
  const key = operationKey(button);
  return !!(
    key &&
    (pendingActions.has(sessionActionKey(key)) ||
      (key === "auth" && Cloud.enabled && (!Cloud.ready || Cloud.loadPhase || Date.now() < authRetryAt)))
  );
}

function syncPendingControls() {
  for (const button of document.querySelectorAll(
    "#app button, #app [data-act=qrAccount], #modal button, #action-confirmation button"
  )) {
    const key = operationKey(button);
    const original = originalButtons.get(button);
    if (!key && !original) continue;
    const pending = pendingActions.get(sessionActionKey(key));
    const trigger = pending?.trigger;
    const matches =
      trigger &&
      (button.form
        ? button.form.id === trigger.form?.id
        : button.dataset.v === trigger.dataset.v &&
          button.dataset.id === trigger.dataset.id &&
          (button.dataset.act === trigger.dataset.act ||
            (button.dataset.act === "arm" && trigger.dataset.act === "confirm")));
    if (actionBlocked(button)) {
      button.setAttribute("aria-disabled", "true");
      if (matches && pending.visible && !original) {
        originalButtons.set(button, { html: button.innerHTML, label: button.getAttribute("aria-label") });
        button.textContent = pending.label;
        button.removeAttribute("aria-label");
        button.setAttribute("aria-busy", "true");
        button.classList.add("action-pending");
      }
    } else {
      button.removeAttribute("aria-disabled");
      if (original) {
        button.innerHTML = original.html;
        if (original.label !== null) button.setAttribute("aria-label", original.label);
        button.removeAttribute("aria-busy");
        button.classList.remove("action-pending");
        originalButtons.delete(button);
      }
    }
  }
  updateProgressRegions();
}
function updateProgressRegions() {
  for (const region of document.querySelectorAll("[data-progress-for]")) {
    const pending = pendingActions.get(sessionActionKey(region.dataset.progressFor));
    const message =
      pending?.slowMessage ||
      (pending?.visible && region.hasAttribute("data-show-immediately") ? pending.label : "");
    if (region.textContent !== message) region.textContent = message;
  }
  const awaiting = pendingActions.has(sessionActionKey(`attendance:${ui.ciEvent}`));
  for (const input of document.querySelectorAll("#modal [data-hours]")) input.readOnly = awaiting;
}
function progressRegion(key, { showAfterDelay = false } = {}) {
  return `<p class="operation-note" role="status" data-progress-for="${esc(key)}" ${showAfterDelay ? "data-show-immediately" : ""}></p>`;
}

async function runPending(key, label, trigger, request, succeeded, failed) {
  const actionKey = sessionActionKey(key);
  if (pendingActions.has(actionKey)) return false;
  const session = state.session.userId;
  const stillHere = () => key === "auth" || session === state.session.userId;
  const pending = { label, trigger, visible: false, slowMessage: "" };
  const confirmationStatus = trigger?.id === "confirm-action" ? $("#confirmation-status") : null;
  const status = confirmationStatus || $("#operation-status");
  pendingActions.set(actionKey, pending);
  syncPendingControls();
  const show = setTimeout(() => {
    pending.visible = true;
    if (!stillHere()) return;
    syncPendingControls();
    // Announce the action in one place, even when a form owns a visible live region.
    const inline = [...document.querySelectorAll("[data-show-immediately]")].some(
      region => region.dataset.progressFor === key
    );
    if (!inline) status.textContent = label;
  }, LOADING_DELAY);
  const slow = setTimeout(() => {
    if (!stillHere()) return;
    const message = !Cloud.online
      ? "You’re offline. Reconnect to check whether this went through."
      : key === "event-guest" || key.startsWith("shift:")
        ? "Your shift change hasn’t been confirmed yet. Keep this page open."
        : key.startsWith("attendance:")
          ? "Waiting for the roster to update. Keep this page open."
          : "Waiting for confirmation from Altruit. Keep this page open.";
    pending.slowMessage = message;
    if (confirmationStatus?.isConnected) {
      confirmationStatus.classList.remove("sr-only");
      confirmationStatus.textContent = message;
    } else if (
      [...document.querySelectorAll("[data-progress-for]")].some(region => region.dataset.progressFor === key)
    ) {
      updateProgressRegions();
    } else if (
      !trigger ||
      trigger.isConnected ||
      [...document.querySelectorAll("button")].some(button => operationKey(button) === key)
    ) {
      toast(message);
    }
  }, SLOW_LOADING_DELAY);
  let result;
  try {
    result = await request();
  } catch (err) {
    if (key === "auth" && err?.code === "auth/too-many-requests") {
      authRetryAt = Date.now() + AUTH_RETRY_DELAY;
      setTimeout(syncPendingControls, AUTH_RETRY_DELAY);
    }
    if (
      Cloud.enabled &&
      err?.code &&
      !["auth/email-not-verified", "auth/verification-cooldown"].includes(err.code)
    )
      Sync.report(
        key === "auth" || key === "verify-email" ? "auth" : "write",
        key === "auth" || key === "verify-email" ? "profile" : "service",
        err
      );
    if (stillHere()) failed?.(err);
    return false;
  } finally {
    clearTimeout(show);
    clearTimeout(slow);
    pendingActions.delete(actionKey);
    syncPendingControls();
    if (confirmationStatus || status.textContent === label) status.textContent = "";
    confirmationStatus?.classList.add("sr-only");
  }
  if (stillHere()) succeeded?.(result);
  return true;
}

function authFormError(id, field, err) {
  const form = document.getElementById(id);
  if (!form) return;
  const message = Cloud.friendly(err);
  if (field) showErrors(form, { [field]: message });
  else form.querySelector(".formerr").textContent = message;
}

function retryLoadButton() {
  const coolingDown = Date.now() < Cloud.retryAt;
  return `<button class="btn secondary" data-act="retryLoad" ${coolingDown ? "disabled" : ""}>${coolingDown ? "Try again in a moment" : "Try again"}</button>`;
}

function loadAccountStatus() {
  if (!Cloud.loadPhase || Cloud.loadPhase === "workspace") return "";
  const profile = Cloud.loadPhase === "profile",
    failed = Cloud.loadStatus === "retry";
  const message = failed
    ? Cloud.loadDenied
      ? "We couldn't access your profile. Contact your Altruit administrator."
      : profile
        ? "Your profile couldn't be opened. Check your connection and try again."
        : "Sign-in is unavailable. Check your connection and try again."
    : Cloud.loadStatus === "slow"
      ? profile
        ? "Your profile is taking longer to open. Check your connection."
        : "Connecting to sign-in is taking longer than usual."
      : profile
        ? "Opening your Altruit profile…"
        : "Connecting to Altruit sign-in…";
  return `<div class="load-account">
    <p class="load-status${failed ? "" : " load-inline"}" ${Cloud.loadStatus === "starting" ? "hidden" : ""}>${message}</p>
    ${
      failed
        ? `<div class="row">${retryLoadButton()}<button class="linkbtn" data-act="syncDetails">View sync details</button>` +
          (profile ? '<button class="linkbtn" data-act="cloudSignOut">Sign out</button>' : "") +
          "</div>"
        : ""
    }
  </div>`;
}

function announceReadStatus() {
  const surface = $("#modal .modal") || $("#app");
  const message = surface.querySelector(".load-status:not([hidden])")?.textContent || "";
  const status = $("#connection-status");
  if (status.textContent !== message) status.textContent = message;
}

function workspaceLoading(u, title, missing) {
  return `<section class="workspace-load"><h1>${esc(title)}</h1>${feedFeedback(missing)}</section>`;
}

function feedFeedback(missing, subject = "", rows = 3, layout = "list") {
  const keys = missing
    .filter(feed => Sync.failed(feed))
    .map(feed => feed.key)
    .join(",");
  const failed = missing.filter(feed => Sync.failed(feed));
  const labels =
    subject ||
    [...new Set((failed.length ? failed : missing).map(f => feedLabels[Sync.type(f.key)]))].join(", ");
  const slow = missing.some(feed => feed.status === "slow");
  const message = failed.length
    ? `Couldn’t load ${labels}. Try again when your connection is available.`
    : slow
      ? `Still loading ${labels}. Check your connection.`
      : `Loading ${labels}…`;
  if (!failed.length && !missing.some(feed => feed.show)) {
    return '<div class="record-buffer" aria-busy="true"></div>';
  }
  return `<div class="record-feedback" aria-busy="${!failed.length}"><p class="load-status">${esc(message)}</p>
    ${failed.length ? `<div class="row"><button class="btn secondary" data-act="retryFeeds" data-v="${esc(keys)}">Try again</button><button class="linkbtn" data-act="syncDetails">View sync details</button></div>` : recordSkeleton(layout, rows)}
  </div>`;
}

function recordSkeleton(layout, rows) {
  const row =
    layout === "roster"
      ? "<span></span><span></span><span></span>"
      : "<span></span><div><span></span><span></span></div>";
  return `<div class="load-skeleton load-skeleton-${layout}" aria-hidden="true">
    ${Array.from({ length: rows }, () => `<div class="load-skeleton-row">${row}</div>`).join("")}</div>`;
}

function syncDetails() {
  const outstanding = Sync.outstanding();
  const labels = [...new Set(outstanding.map(f => feedLabels[Sync.type(f.key)]))];
  return `<div class="spread"><h2>Sync details</h2><button class="btn secondary sm" data-act="close">Close</button></div>
    <p>${labels.length ? "Waiting for " + esc(labels.join(", ")) + "." : Cloud.loadPhase ? "Your account connection is waiting for a successful response." : "Your workspace is up to date."}</p>
    ${Sync.history.length ? `<ul class="sync-log">${Sync.history.map(entry => `<li><time>${esc(new Date(entry.time).toLocaleTimeString())}</time> · ${esc(feedLabels[entry.collection] || entry.collection)} · ${esc(entry.operation)} · <code>${esc(entry.code)}</code></li>`).join("")}</ul>` : ""}
    ${outstanding.some(feed => Sync.failed(feed)) ? '<button class="btn" data-act="retryAllFeeds">Retry unavailable records</button>' : ""}`;
}

// Keep submitted values available when a live write fails, and confirm only acknowledged records.
function saveFormRecord(form, coll, change, label, done) {
  if (DB.live) {
    return runPending(
      form.id,
      label,
      form.querySelector('[type="submit"]'),
      () => DB.commit(coll, [change]),
      done,
      error => toast("Couldn’t save this change. " + Cloud.friendly(error), "bad")
    );
  }
  if (change.record) DB.add(coll, change.record);
  else
    DB.update(
      coll,
      state[coll].find(record => record.id === change.id),
      change.fields
    );
  done();
}
