/* Event-only guest registration and upgrades for existing guest passes. */
"use strict";

const INVITE_PATTERN = /^[A-Z0-9]{12}$/;
const CLUB_CODE_PATTERN = /^[A-Z0-9]{2,6}-([A-Z0-9]{6}|[A-Z0-9]{12})$/;
const GUEST_FLAG = "volunteerhub-guest"; // this browser holds a guest pass (keep the sign-in after the tab closes)

/* ----- Links ----- */
// Reads ?invite=, ?join= and ?event= once at start-up, then removes them from the address bar.
function readInviteFromURL() {
  let params;
  try {
    params = new URLSearchParams(location.search);
  } catch (e) {
    return null;
  }
  if (!["invite", "join", "event", "shift", "coordinator"].some(key => params.has(key))) return null;
  const invite = normalizeCode(params.get("invite") || ""),
    join = normalizeCode(params.get("join") || "");
  const event = Number(params.get("event"));
  const code = INVITE_PATTERN.test(invite) ? invite : CLUB_CODE_PATTERN.test(join) ? join : "";
  try {
    history.replaceState(history.state, "", location.pathname + location.hash);
  } catch (e) {}
  const sample = params.get("sample") === "1";
  if (params.has("shift")) {
    const pass = params.get("shift");
    return {
      type: "event",
      sample,
      example: sample ? params.get("example") : null,
      code: /^[0-9a-f]{48}$/.test(pass) ? pass : "",
    };
  }
  if (code && Number.isSafeInteger(event) && event > 0) {
    return {
      type: "event",
      code,
      legacyKind: CLUB_CODE_PATTERN.test(code) ? "club" : "organization",
      legacyEventId: event,
    };
  }
  return { type: "retired" };
}
function enterEventLink(invite) {
  ui.invite = invite;
  ui.eventGuest = null;
  ui.qrSigningIn = false;
  ui.eventRegistrationMode = null;
}

function clearEventLink() {
  enterEventLink(null);
  if (history.state?.eventInvite) {
    const { eventInvite, ...rest } = history.state;
    history.replaceState(rest, "", location.href);
  }
}

function eventAccountSelected() {
  const user = currentUser();
  return Boolean(
    user && !user.guest && !ui.invite?.sample && !Cloud.pendingProfile && ui.eventRegistrationMode !== "guest"
  );
}

function workspaceCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}
function eventSignUpLink(code, sample = false, example = null) {
  const params = new URLSearchParams({ shift: code });
  if (sample) params.set("sample", "1");
  if (sample && example) params.set("example", String(example));
  const link = new URL(location.href);
  link.search = params.toString();
  link.hash = "join";
  return link.href;
}

/* ----- QR codes (drawn locally with the bundled qrcode-generator library; nothing is sent anywhere) ----- */
function qrMatrix(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return { n, dark: (r, c) => qr.isDark(r, c) };
}
function qrSVG(text, label) {
  const { n, dark } = qrMatrix(text),
    margin = 4,
    size = n + margin * 2;
  let path = "";
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) if (dark(r, c)) path += `M${c + margin} ${r + margin}h1v1h-1z`;
  return `<svg class="qr-code" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label)}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
function downloadQR(text, title) {
  const { n, dark } = qrMatrix(text),
    scale = 12,
    margin = 4,
    size = (n + margin * 2) * scale,
    caption = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size + caption;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = "#000";
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (dark(r, c)) g.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
  g.font = "600 22px system-ui, sans-serif";
  g.textAlign = "center";
  g.fillText(String(title).slice(0, 48), size / 2, size + 22);
  g.font = "16px system-ui, sans-serif";
  g.fillStyle = "#333";
  g.fillText("Scan to sign up for this event.", size / 2, size + 48);
  canvas.toBlob(blob => {
    if (!blob)
      return toast("Your browser couldn't create the image. Take a screenshot of the code instead.", "bad");
    const a = document.createElement("a"),
      href = URL.createObjectURL(blob);
    a.href = href;
    a.download = `altruit-qr-${
      String(title)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "guest"
    }.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    toast("QR code downloaded.");
  }, "image/png");
}
function shareBlock(link, title) {
  return `<div class="share-block">${qrSVG(link, `QR code for ${title}`)}
    <div class="stack">
      <div class="field"><label for="share-link">Event sign-up link</label><input id="share-link" class="share-link" value="${esc(link)}" readonly></div>
      <div class="row"><button class="btn" type="button" data-act="copyLink" data-v="${esc(link)}">Copy link</button>
        <button class="btn secondary" type="button" data-act="downloadQR" data-v="${esc(link)}" data-id="${esc(title)}">Download QR code</button></div>
      <p class="muted small">Guests can sign up without an account. This link does not give club membership.</p>
    </div></div>`;
}
function openShare(title, intro, link, extra = "") {
  openModal(`<div class="spread"><h2>Share ${esc(title)}</h2><button class="btn secondary sm" data-act="close">Close</button></div>
    <p class="muted">${intro}</p>${shareBlock(link, title)}${extra}`);
}

function shareEvent(id, trigger) {
  const u = currentUser(),
    event = eventById(id);
  if (!canEditEvent(event)) return;
  // A different device can preview built-in examples, never custom records from this browser.
  const fixture = ui.demo && seed().events.find(e => e.id === id);
  const preview =
    fixture &&
    ["title", "clubId", "date", "start", "end", "location", "desc"].every(key => event[key] === fixture[key]);
  const message = DB.live
    ? "Scan to sign up for this event only."
    : preview
      ? "Demo only. Other devices can preview this shift. Sign-ups stay in this browser."
      : "Sample link. Only this browser can open it.";
  const renderLink = ({ code }) =>
    openShare(
      event.title,
      `${fmtDate(event.date)} · ${timeRange(event)}. ${message}`,
      eventSignUpLink(code, ui.demo, preview ? id + "." + event.date : null),
      `<p class="share-revoke"><button class="linkbtn" type="button" data-act="revokeEventLink" data-v="${code}" aria-haspopup="dialog">Turn off this event link</button></p>`
    );
  if (DB.live) {
    const view = ui.view;
    const dialog = $("#modal").firstElementChild;
    return runPending(
      "share-event:" + id,
      "Preparing QR code…",
      trigger,
      () => Cloud.workspace("createLink", { eventId: id }),
      result => {
        if (ui.view === view && $("#modal").firstElementChild === dialog && canEditEvent(eventById(id)))
          renderLink(result);
      },
      error => toast(Cloud.friendly(error), "bad")
    );
  }
  const links = (state.workspaceLinks ||= {});
  let code = Object.keys(links).find(key => links[key].eventId === id && !links[key].revoked);
  if (!code) {
    code = workspaceCode();
    links[code] = { eventId: id, createdBy: u.id };
    save();
  }
  renderLink({ code });
}

function revokeEventLink(code, opener) {
  openConfirmation(
    {
      title: "Turn off this event link?",
      detail: "The link and QR code will stop accepting sign-ups. Existing registrations stay on the roster.",
      label: "Turn off link",
      key: "revoke-link",
      compact: true,
      opener,
    },
    trigger => {
      const done = () => {
        closeModal();
        toast("Event link turned off.");
      };
      if (DB.live)
        return runPending(
          "revoke-link",
          "Turning off link…",
          trigger,
          () => Cloud.workspace("revokeLink", { code }),
          done,
          error => confirmationError(trigger, Cloud.friendly(error))
        );
      if (state.workspaceLinks?.[code]) state.workspaceLinks[code].revoked = true;
      save();
      done();
    }
  );
}
function guestView() {
  if (ui.invite?.type === "event") return eventGuestView();
  return invitePage(`<h1>Use an event link or club code</h1>
    <p>Ask the organizer for the link to a specific event. To join a club, sign in and enter its join code under Clubs.</p>
    <div><a href="#home" class="btn secondary" data-act="exitWorkspaceInvite">Back to Altruit</a></div>`);
}

/* ----- Guest accounts ----- */
function guestSaveCard() {
  return `<section class="card stack guest-save" style="max-width:720px" aria-labelledby="guest-save-title">
    <h2 id="guest-save-title">Keep your hours on any device</h2>
    <p class="muted">You're using a guest pass saved in this browser. If you clear your browser or switch devices, you can't get back in. Add an email and password to keep your shifts and hours. This is optional.</p>
    <form id="guestUpgradeForm" class="stack" novalidate>
      <div class="field"><label for="gu-email">Email</label><input id="gu-email" name="email" type="email" maxlength="254" autocomplete="email"><span class="ferr" id="e-email"></span></div>
      <div class="field"><label for="gu-pass">Password</label><input id="gu-pass" name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128" aria-describedby="gu-pass-help"><span class="muted small" id="gu-pass-help">At least 8 characters, a number, and a capital letter.</span><span class="ferr" id="e-password"></span></div>
      <div class="field"><label for="gu-pass2">Confirm password</label><input id="gu-pass2" name="confirm" type="password" autocomplete="new-password" maxlength="128"><span class="ferr" id="e-confirm"></span></div>
      <div class="row"><button class="btn" type="submit">Save my hours</button></div>
    </form>
  </section>`;
}
function doGuestUpgrade(form) {
  const d = Object.fromEntries(new FormData(form).entries()),
    u = currentUser(),
    live = Cloud.enabled;
  if (!u?.guest) return;
  const email = String(d.email || "")
    .trim()
    .toLowerCase();
  const errs = {
    email: V.email(email),
    password: V.password(d.password || ""),
    confirm: d.password !== d.confirm ? "Passwords don't match." : "",
  };
  if (!errs.email && !live && state.users.some(x => x.email === email))
    errs.email = "An account with this email already exists.";
  if (!showErrors(form, errs)) return;
  if (live) {
    return runPending(
      "guest-upgrade",
      "Saving your account…",
      form.querySelector('[type="submit"]'),
      () => Cloud.upgradeGuest(email, d.password),
      () =>
        toast("Check your email for the verification link. Your hours move to your account once you verify."),
      err => showErrors(form, { email: Cloud.friendly(err) })
    );
  }
  const h = hashPassword(d.password);
  DB.update("users", u, { email, guest: false, passSalt: h.salt, passHash: h.hash });
  state.memberships
    .filter(m => m.userId === u.id)
    .forEach(m => {
      m.email = email;
    });
  save();
  render();
  toast("Your hours are saved. Sign in with your email next time.");
}
function guestSignOutPrompt() {
  openModal(`<h2>Sign out of your guest pass?</h2>
    <p>Your guest pass only works in this browser. After you sign out, you can't get back to these shifts and hours unless you save them with an email first.</p>
    <div class="row"><button class="btn" data-act="nav" data-v="profile">Save my hours first</button><button class="btn danger" data-act="logout" data-v="confirm">Sign out anyway</button></div>`);
}

function localInvitation(invite) {
  return invite.sample || (OFFLINE_WORKBOOK && !window.FIREBASE_CONFIG?.apiKey);
}
function inviteInput(invite) {
  return {
    code: invite.code,
    ...(invite.legacyKind ? { legacyKind: invite.legacyKind, legacyEventId: invite.legacyEventId } : {}),
  };
}
function localEventInvite(invite, allowExample = false) {
  const data = invite.sample ? demoWorkspace() : state;
  const link = data.workspaceLinks?.[invite.code];
  if (allowExample && invite.sample && !link && invite.example) {
    const example = data.events.find(e => e.id + "." + e.date === invite.example);
    if (example && !eventHasEnded(example)) return { event: example, preview: true };
  }
  const event = data.events.find(item => item.id === (link?.eventId || invite.legacyEventId));
  const club = event?.clubId && data.clubs.find(item => item.id === event.clubId);
  const valid =
    invite.legacyKind === "club"
      ? !isOpenClub(club) && data.clubCodes[event?.clubId] === invite.code
      : invite.legacyKind === "organization"
        ? data.invites.some(i => i.code === invite.code && i.active && !event?.clubId)
        : link && !link.revoked;
  if (!event || eventHasEnded(event) || club?.archived || !valid)
    throw { workspaceMessage: "This event link is no longer available." };
  return { data, event };
}
async function loadGuestEvent() {
  const invite = ui.invite;
  if (invite?.type !== "event" || !invite.code) return;
  if (ui.eventGuest?.loading) return;
  const entry = (ui.eventGuest = { loading: true });
  const update = () => {
    if (ui.invite === invite && ui.eventGuest === entry) render();
  };
  const show = setTimeout(() => {
    entry.show = true;
    update();
  }, LOADING_DELAY);
  const slow = setTimeout(() => {
    entry.slow = true;
    update();
  }, SLOW_LOADING_DELAY);
  render();
  try {
    const result = await (localInvitation(invite)
      ? localEventInvite(invite, true)
      : Cloud.workspace("eventPreview", inviteInput(invite), { publicAccess: true }));
    if (ui.invite === invite)
      ui.eventGuest = { event: result.event, preview: invite.sample && result.preview };
  } catch (error) {
    if (ui.invite === invite) ui.eventGuest = { error: Cloud.friendly(error), retryable: error.retryable };
  } finally {
    clearTimeout(show);
    clearTimeout(slow);
  }
  if (ui.invite === invite) render();
}
function invitePage(content) {
  return `<div class="public-site public-auth"><a class="pv-skip" href="#main">Skip to content</a>
    <header class="public-header auth-masthead"><a class="public-brand" href="#home" data-act="exitWorkspaceInvite">${LOGO}Altruit</a></header>
    <main id="main" class="auth-spread" tabindex="-1"><div class="login-card link-card">${content}</div></main>${publicFooter()}</div>`;
}
function eventGuestView() {
  const entry = ui.eventGuest || {
    loading: !!ui.invite?.code,
    error: "Ask the event organizer for a new link.",
  };
  if (entry.result) {
    const waiting = entry.result.status === "waitlist";
    return invitePage(`<h1>${waiting ? "You’re on the waitlist" : "You’re signed up"}</h1>
      <p>${esc(entry.event.title)} · ${fmtDate(entry.event.date)} · ${timeRange(entry.event)}</p>
      ${waiting ? "<p>Position " + entry.result.position + " on the waitlist.</p>" : ""}
      <p>${esc(entry.event.location)}</p><div><a href="#home" class="btn secondary" data-act="exitWorkspaceInvite">Return to Altruit</a></div>`);
  }
  const event = entry.event;
  if (!event)
    return invitePage(`<h1>Event sign-up</h1>
    ${
      entry.loading
        ? `<div class="event-link-loading" aria-busy="true">
      <p class="load-status load-inline" ${entry.show ? "" : "hidden"}>${
        entry.slow ? "Still checking this event link. Check your connection." : "Checking this event link…"
      }</p>
      ${entry.show ? recordSkeleton("event", 1) : ""}</div>`
        : `<p role="status">${esc(entry.error)}</p><div class="row">
        ${entry.retryable ? '<button class="btn secondary" data-act="retryGuestEvent">Try again</button>' : ""}
        <a class="linkbtn" href="#home" data-act="exitWorkspaceInvite">Back to Altruit</a></div>`
    }`);
  if (entry.preview)
    return invitePage(`<h1>${esc(event.title)}</h1>
    <p class="shift-when">${fmtDate(event.date)} · ${timeRange(event)}</p>
    <p>${esc(event.location)}</p><p>${esc(event.desc)}</p>
    <p class="muted">Demo preview. To try signing up, open the link in the browser that created it.</p>
    <a class="linkbtn" href="#home" data-act="exitWorkspaceInvite">Back to Altruit</a>`);
  const u = currentUser(),
    signed = eventAccountSelected();
  return invitePage(`<div><h1>${esc(event.title)}</h1><p class="shift-when">${fmtDate(event.date, { weekday: "long", month: "long", day: "numeric" })} <span>${timeRange(event)}</span></p>
    <p>${esc(event.location)}</p>${event.desc ? `<p class="shift-description">${esc(event.desc)}</p>` : ""}
    ${shiftAgeRequirements(event)}
    ${
      event.bring || event.wear
        ? `<dl class="invite-details">
      ${event.bring ? `<div><dt>Bring</dt><dd>${esc(event.bring)}</dd></div>` : ""}
      ${event.wear ? `<div><dt>Wear</dt><dd>${esc(event.wear)}</dd></div>` : ""}</dl>`
        : ""
    }</div>
    ${
      !ui.invite.sample && Cloud.enabled
        ? `<div class="row event-signup-mode">
      ${
        signed
          ? '<button type="button" class="linkbtn" data-act="eventRegistrationGuest">Use guest sign-up</button>'
          : u && !u.guest && !Cloud.pendingProfile
            ? '<button type="button" class="btn secondary" data-act="eventRegistrationAccount">Sign up with my Altruit account</button>'
            : '<a class="btn secondary" href="#login" data-act="qrAccount">Sign up with my Altruit account</a>'
      }
    </div>`
        : ""
    }
    <form id="eventGuestForm" class="stack" novalidate>
      ${
        signed
          ? `<p id="event-account" tabindex="-1">Signing up as <strong>${esc(u.name)}</strong> · ${esc(u.email)}</p>`
          : `
      <h2>Sign up as a guest</h2>
      ${!ui.invite.sample && Cloud.enabled ? '<p class="muted small">Guest hours count toward the event’s total. Sign in to keep a record on your account.</p>' : ""}
      <div class="field"><label for="eg-name">Full name</label><input id="eg-name" name="name" autocomplete="name" maxlength="80" required aria-describedby="e-name"><span id="e-name" class="ferr"></span></div>
      <div class="field"><label for="eg-email">Email</label><input id="eg-email" name="email" autocomplete="email" type="email" maxlength="254" required aria-describedby="eg-contact e-email"><small id="eg-contact" class="muted">Used by the organizer to contact you about the event.</small><span id="e-email" class="ferr"></span></div>
      ${ageConfirmation("eg-age")}`
      }
      ${signupComments("eg-comments")}
      ${progressRegion("event-guest")}
      <p class="formerr" id="event-guest-error" role="alert"></p>
      <button class="btn" type="submit">${(event.registeredCount ?? 0) >= event.slots ? "Join waitlist" : "Sign up for event"}</button>
    </form>`);
}
function saveEventGuest(form) {
  const invite = ui.invite,
    entry = ui.eventGuest;
  if (!invite?.code || !entry?.event) return;
  const payload = new FormData(form),
    name = String(payload.get("name") || "").trim(),
    email = String(payload.get("email") || "")
      .trim()
      .toLowerCase();
  const comments = String(payload.get("comments") || "").trim();
  const ageConfirmed = payload.get("ageConfirmed") === "on";
  const u = currentUser(),
    signed = eventAccountSelected();
  if (
    !showErrors(form, {
      name: signed ? "" : V.name(name),
      email: signed ? "" : V.email(email),
      ageConfirmed: signed || ageConfirmed ? "" : "Confirm that you are at least 13 years old.",
      comments: V.text(comments, "comments", 0, 500, true),
    })
  )
    return;
  const done = result => {
    if (ui.invite !== invite) return;
    ui.eventGuest = { ...entry, result };
    render();
    $("#page-title")?.focus();
  };
  const failure = error => {
    if (ui.invite !== invite) return;
    const target = $("#event-guest-error");
    if (target)
      target.textContent = error?.unconfirmed
        ? signed
          ? "Your sign-up is still unconfirmed. Try again with your account to check your place."
          : "Your sign-up is still unconfirmed. Submit again with the same guest email to check your place."
        : Cloud.friendly(error);
  };
  if (!localInvitation(invite))
    return runPending(
      "event-guest",
      "Saving your sign-up…",
      form.querySelector('[type="submit"]'),
      () =>
        Cloud.workspace(
          "register",
          { ...inviteInput(invite), ...(signed ? {} : { name, email, ageConfirmed }), comments },
          { publicAccess: !signed }
        ),
      done,
      failure
    );
  try {
    const { event, data } = localEventInvite(invite);
    const existing = data.regs.find(
      r =>
        r.eventId === event.id &&
        (signed ? r.userId === u.id : r.guestEmail === email) &&
        r.status !== "cancelled"
    );
    if (signed && findClash(u.id, event))
      throw { workspaceMessage: "This event overlaps another sign-up on your schedule." };
    const booked = data.regs.filter(r => r.eventId === event.id && HOLDS_SPOT.includes(r.status)).length;
    const waiting = data.regs.filter(r => r.eventId === event.id && r.status === "waitlist");
    const status = existing?.status || (booked < event.slots ? "registered" : "waitlist");
    if (!existing) {
      data.regs.push({
        id: nid(data.regs),
        eventId: event.id,
        userId: signed ? u.id : "guest_" + workspaceCode(),
        status,
        hours: 0,
        comments,
        linked: true,
        ...(signed ? {} : { guestName: name, guestEmail: email }),
      });
      if (invite.sample) localStorage.setItem(DEMO_KEY, JSON.stringify(data));
      else save();
    }
    done({
      status,
      position: status === "waitlist" ? (existing ? waiting.indexOf(existing) + 1 : waiting.length + 1) : 0,
    });
  } catch (error) {
    failure(error);
  }
}
