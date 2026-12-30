"use strict";

function eventAddressFields(event){
  const a=event.address || {};
  return `<div class="event-form event-address">
    ${!a.street && event.location ? `<p class="muted">Previous location: ${esc(event.location)}.</p>` : ""}
    <div class="field">
      <label for="ef-loc">Street address</label>
      <input id="ef-loc" name="street" autocomplete="off" maxlength="100" value="${esc(a.street || "")}"
        placeholder="e.g. 1200 Main Street" aria-describedby="ef-address-hint e-street">
      <span class="muted small" id="ef-address-hint">Start with the street number. Add a city for more specific suggestions, or enter the full address below.</span>
      <span class="ferr" id="e-street"></span>
      <div id="ef-address-status" class="muted small" role="status"></div>
      <ul id="ef-address-results" class="address-suggestions" aria-label="Suggested addresses" hidden></ul>
    </div>
    <div class="grid3">
      <div class="field"><label for="ef-city">City</label><input id="ef-city" name="city" maxlength="60" autocomplete="off" value="${esc(a.city || "")}" aria-describedby="e-city"><span class="ferr" id="e-city"></span></div>
      <div class="field"><label for="ef-state">State</label><select id="ef-state" name="state" aria-describedby="e-state">
        <option value="">Choose a state</option>${Object.entries(EventAddress.states).sort((x,y)=>x[1].localeCompare(y[1])).map(([id,name])=>`<option value="${id}" ${a.state===id ? "selected" : ""}>${name}</option>`).join("")}</select><span class="ferr" id="e-state"></span></div>
      <div class="field"><label for="ef-zip">ZIP code</label><input id="ef-zip" name="zip" maxlength="5" inputmode="numeric" autocomplete="off" value="${esc(a.zip || "")}" aria-describedby="e-zip"><span class="ferr" id="e-zip"></span></div>
    </div>
    ${DB.live ? '<p class="muted small">Suggestions by <a href="https://photon.komoot.io/" target="_blank" rel="noopener noreferrer">Photon</a> using <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>.</p>' : ""}
  </div>`;
}

function closeAddressResults(form){
  clearTimeout(form.addressTimer);
  form.addressRequest = null;
  const list = form.querySelector("#ef-address-results");
  list.hidden = true;
  list.replaceChildren();
  form.querySelector("#ef-address-status").textContent="";
}

function suggestEventAddresses(form){
  closeAddressResults(form);
  form.addressSelection = null;
  const query=form.elements.street.value.trim().replace(/\s+/g," ");
  if(query.length<8 || !EventAddress.streetNumber.test(query)) return;
  const request = {};
  form.addressRequest = request;
  form.addressTimer = setTimeout(async ()=>{
    const current=()=>form.isConnected && form.addressRequest===request;
    if(!current()) return;
    const status = form.querySelector("#ef-address-status");
    status.textContent="Looking up addresses…";
    try{
      const clubId=asId(form.elements.club.value)||null;
      const local=homeZip();
      const items=DB.live ? (await Cloud.workspace("lookupEventAddress",{query,clubId})).items :
        VENUES.filter(venue=>EventAddress.streetNumber.test(venue.address) &&
          `${venue.address} ${venue.name} ${local.city} ${local.st}`.toLowerCase().includes(query.toLowerCase()))
          .map(venue=>({address:{street:venue.address,city:local.city,state:local.st,zip:local.zip}}));
      if(!current()) return;
      form.addressMatches=items;
      const list=form.querySelector("#ef-address-results");
      list.innerHTML=items.map(({address:a},i)=>`<li><button class="address-suggestion" type="button" data-act="chooseEventAddress" data-v="${i}">
        <strong>${esc(a.street)}</strong><span>${esc(a.city)}, ${esc(a.state)} ${esc(a.zip)}</span></button></li>`).join("");
      list.hidden=!items.length;
      status.textContent=items.length ? `${items.length} ${items.length===1 ? "suggestion" : "suggestions"} available.` :
        "No suggestions found. Add the city to your search or complete the address below.";
    }catch(error){
      if(current()) status.textContent=error.workspaceMessage || "Address suggestions are unavailable. Enter the address below.";
    }
  },750);
}

function chooseEventAddress(form,index){
  const item=form.addressMatches?.[index];
  if(!item || !EventAddress.valid(item.address)) return;
  for(const [name,value] of Object.entries(item.address)) form.elements[name].value=value;
  closeAddressResults(form);
  form.addressSelection=item;
  form.querySelector("#ef-address-status").textContent="Address filled in. Check that it matches the meeting place.";
  for(const name of ["street","city","state","zip"]){
    form.elements[name].removeAttribute("aria-invalid");
    form.querySelector(`#e-${name}`).textContent="";
  }
  form.elements.street.focus();
}

function eventEditorStep(form, step){
  closeAddressResults(form);
  form.dataset.step=step;
  for(const section of form.querySelectorAll("[data-event-step]")) section.hidden=Number(section.dataset.eventStep)!==step;
  for(const item of form.querySelectorAll("[data-event-step-label]")){
    if(Number(item.dataset.eventStepLabel)===step) item.setAttribute("aria-current","step");
    else item.removeAttribute("aria-current");
  }
  const back=form.querySelector('[data-act="eventStep"][data-v="-1"]'), next=form.querySelector('[data-act="eventStep"][data-v="1"]');
  back.hidden=step===1; next.hidden=step===3;
  next.textContent=step===1 ? "Continue to location" : "Review event";
  form.querySelector('[type="submit"]').hidden=step!==3;
  const heading=form.querySelector(`[data-event-step="${step}"] h3`);
  heading.focus({preventScroll:true});
  form.closest(".modal").scrollTop=0;
}

function moveEventEditor(form, delta){
  const step=Number(form.dataset.step);
  const next=Math.min(3,Math.max(1,step+delta));
  if(delta>0){
    const {d,errs,clubId,repeat,n}=readEventDraft(form);
    const currentErrors=Object.fromEntries(Object.entries(errs).filter(([key])=>
      form.querySelector(`[data-event-step="${step}"] #e-${key}`)));
    if(revealEventErrors(form,currentErrors)) return;
    if(next===3){
      const club=clubById(clubId);
      const audience=!club ? "Public" : club.visibility==="public" ? `${club.name} · Public` : `${club.name} · Members and invited guests`;
      form.querySelector("#event-draft-summary").innerHTML=`<div class="event-review"><h4>${esc(d.title)}</h4>
        <p>${esc(fmtDate(d.date))} · ${esc(timeRange(d))}</p><p>${esc(d.location)}</p>
        <p>${esc(audience)} · ${n} ${n===1 ? "spot" : "spots"}${repeat ? ` · ${repeat+1} weekly shifts` : ""}</p></div>
        <p class="muted small">${club && club.visibility!=="public" ? "Members can find this shift in Club events after publishing." : "Volunteers can find this shift in Public Opportunities after publishing."}</p>`;
    }
  }
  form.querySelector("#ef-err").textContent="";
  eventEditorStep(form,next);
}

document.addEventListener("input",event=>{
  if(event.target.id==="ef-loc") suggestEventAddresses(event.target.form);
});
document.addEventListener("keydown",event=>{
  const form=event.target.closest?.("#eventForm");
  const list=form?.querySelector("#ef-address-results");
  if(!list || list.hidden) return;
  const current=event.target.closest(".address-suggestion");
  if(event.key==="Escape" && (event.target.id==="ef-loc" || current)){
    event.preventDefault();
    event.stopImmediatePropagation();
    closeAddressResults(form);
    form.elements.street.focus();
  }else if(event.key==="ArrowDown" && event.target.id==="ef-loc"){
    event.preventDefault();
    list.querySelector("button")?.focus();
  }
});
