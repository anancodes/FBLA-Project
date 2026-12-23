/*
 * views/settings.js
 * Organization name, home ZIP code, and description
 * entered here appear across the whole site: header, login page, event details,
 * and addresses. This is what lets any nonprofit
 * use VolunteerHub as its own.
 */
"use strict";

function cSettings(u){
  const o = state.org, canEdit = DB.live ? !!u.admin : DB.isVerifiedCoordinator(u);
  if (!canEdit) return `<div class="head"><div><h1>Settings</h1></div></div><div class="empty">Only site admins can change organization settings.</div>`;
  return `<div class="head"><div><h1>Settings</h1><p class="muted">Your organization's details. Changes show up everywhere on the site right away.</p></div></div>
  ${GmailAlerts.panel()}
  <form id="orgForm" class="settings-form stack" novalidate>
    <h2>Organization</h2>
    <div class="field"><label for="org-name">Organization name</label><input id="org-name" name="name" maxlength="60" value="${esc(o.name)}" placeholder="e.g. Lakeside Food Bank"><span class="ferr" id="e-name"></span></div>
    <div class="field"><label for="org-zip">Home ZIP code</label><input id="org-zip" name="zip" inputmode="numeric" maxlength="5" value="${esc(o.zip)}" placeholder="e.g. 20001"><span class="muted small">Currently <b>${esc(orgPlace())}</b>. Nearby searches use this ZIP when no event address is available.</span><span class="ferr" id="e-zip"></span></div>
    <div class="field"><label for="org-contact">Public contact email <span class="muted">(optional)</span></label>
      <input id="org-contact" name="contact" type="email" maxlength="254" value="${esc(o.contact || "")}" aria-describedby="org-contact-help e-contact">
      <small class="muted" id="org-contact-help">Use an address volunteers can email about organization events. This address is public.</small><span class="ferr" id="e-contact"></span></div>
    <div class="field"><label for="org-about">Short description <span class="muted">(optional)</span></label><textarea id="org-about" name="about" rows="2" maxlength="160" placeholder="One sentence about your mission, shown on the login page.">${esc(o.about)}</textarea><span class="ferr" id="e-about"></span></div>
    <div class="row"><button class="btn" type="submit">Save settings</button></div>
  </form>
  ${DB.live ? `<section class="card stack" style="max-width:720px"><h2>Getting started</h2><p class="muted">New organization? Add a few sample events to see how everything works. You can edit or delete them before they end.</p><div class="row"><button class="btn secondary" data-act="sampleEvents">Add 6 sample events</button></div></section>` : ""}
  `;
}
