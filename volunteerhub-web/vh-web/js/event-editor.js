"use strict";

function onlineAddresses(){
  return DB.live || (ui.demo && Cloud.enabled && !!window.FIREBASE_APP_CHECK_SITE_KEY && !OFFLINE_WORKBOOK);
}

function eventAddressFields(event){
  const a=event.address || {};
  return `<div class="event-form event-address">
    ${!a.street && event.location ? `<p class="muted">Previous location: ${esc(event.location)}.</p>` : ""}
    <div class="field">
      <label for="ef-loc">Street address</label>
      <input id="ef-loc" name="street" autocomplete="off" maxlength="180" value="${esc(a.street || "")}"
        placeholder="e.g. 20700 Kingsland Blvd" aria-describedby="ef-address-hint e-street" aria-controls="ef-address-results">
      <span class="muted small" id="ef-address-hint">Type the street number and name, or paste the full address.</span>
      <span class="ferr" id="e-street"></span>
      <div id="ef-address-status" class="muted small" role="status"></div>
      <ul id="ef-address-results" class="address-suggestions" aria-label="Suggested addresses" hidden></ul>
    </div>
    <button type="button" class="linkbtn" id="ef-manual" data-act="manualEventAddress" aria-controls="ef-locality" ${a.street ? "hidden" : ""}>Enter address manually</button>
    <div id="ef-locality" class="grid3" ${a.street ? "" : "hidden"}>
      <div class="field"><label for="ef-city">City</label><input id="ef-city" name="city" maxlength="60" autocomplete="off" value="${esc(a.city || "")}" aria-describedby="e-city"><span class="ferr" id="e-city"></span></div>
      <div class="field"><label for="ef-state">State</label><select id="ef-state" name="state" aria-describedby="e-state">
        <option value="">Select state</option>${Object.entries(EventAddress.states).sort((x,y)=>x[1].localeCompare(y[1])).map(([id,name])=>`<option value="${id}" ${a.state===id ? "selected" : ""}>${name}</option>`).join("")}</select><span class="ferr" id="e-state"></span></div>
      <div class="field"><label for="ef-zip">ZIP code</label><input id="ef-zip" name="zip" maxlength="5" inputmode="numeric" autocomplete="off" value="${esc(a.zip || "")}" aria-describedby="e-zip"><span class="ferr" id="e-zip"></span></div>
    </div>
    ${onlineAddresses() ? '<p class="muted small">Address searches are sent to <a href="https://photon.komoot.io/" target="_blank" rel="noopener noreferrer">Photon</a>. Map data <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>.</p>' : ""}
  </div>`;
}

function showLocality(form,show=true){
  form.querySelector("#ef-locality").hidden=!show;
  form.querySelector("#ef-manual").hidden=show;
}

function closeAddressResults(form){
  clearTimeout(form.addressTimer);
  form.addressRequest=null;
  form.addressMatches=[];
  const list=form.querySelector("#ef-address-results");
  list.hidden=true;
  list.replaceChildren();
  form.querySelector("#ef-address-status").textContent="";
}

function manualEventAddress(form){
  form.manualAddress=true;
  closeAddressResults(form);
  form.addressSelection=null;
  showLocality(form);
  form.elements[form.elements.street.value ? "city" : "street"].focus();
}

function fillEventAddress(form,item,automatic){
  if(!item || !EventAddress.valid(item.address)) return;
  closeAddressResults(form);
  showLocality(form);
  for(const name of ["street","city","state","zip"]){
    // Do not move the caret or replace partial input while the organizer is typing.
    if(name!=="street" || !automatic) form.elements[name].value=item.address[name];
    form.elements[name].removeAttribute("aria-invalid");
    form.querySelector(`#e-${name}`).textContent="";
  }
  form.addressSelection={...item,input:form.elements.street.value};
  form.querySelector("#ef-err").textContent="";
  form.querySelector("#ef-address-status").textContent=item.manual ? "Check the city, state and ZIP before saving." : "City, state and ZIP filled in.";
  if(!automatic) form.elements.street.focus();
  return true;
}

function chooseEventAddress(form,index){
  fillEventAddress(form,form.addressMatches?.[index],false);
}

function sampleAddresses(query){
  const local=homeZip();
  const items=VENUES.filter(v=>EventAddress.streetNumber.test(v.address))
    .map(v=>({address:{street:v.address,city:local.city,state:local.st,zip:local.zip}}));
  const prefix=EventAddress.normalize(query);
  return items.filter(({address})=>EventAddress.normalize(EventAddress.display(address)).startsWith(prefix));
}

async function findEventAddresses(form,query){
  const sample=DB.live ? [] : sampleAddresses(query);
  if(sample.length || !onlineAddresses()) return sample;
  const clubId=asId(form.elements.club.value)||null;
  const cache=form.addressCache ||= new Map();
  const key=JSON.stringify([clubId,query.toLowerCase()]);
  if(cache.has(key)) return cache.get(key);
  const {items}=DB.live ? await Cloud.workspace("lookupEventAddress",{query,clubId}) :
    await Cloud.workspace("demoAddress",{query},{publicAccess:true});
  const number=query.split(" ")[0].toLowerCase();
  const valid=items.filter(item=>EventAddress.valid(item.address) &&
    item.address.street.split(" ")[0].toLowerCase()===number).slice(0,5);
  // The saved ZIP is a local tie-breaker only. No volunteer ZIP goes to the search provider.
  const origin=userLocation(currentUser());
  if(origin){
    const miles=({address})=>{const point=lookupZip(address.zip);return point ? distanceMiles(point,origin) : Infinity;};
    valid.sort((a,b)=>miles(a)-miles(b));
  }
  if(cache.size>=16) cache.delete(cache.keys().next().value);
  cache.set(key,valid);
  return valid;
}

function suggestEventAddresses(form){
  closeAddressResults(form);
  form.addressSelection=null;
  if(form.manualAddress) return;
  const query=form.elements.street.value.trim().replace(/\s+/g," ");
  for(const name of ["city","state","zip"]) form.elements[name].value="";
  showLocality(form,false);
  if(query.length<5 || !EventAddress.streetNumber.test(query)) return;
  const request={};
  form.addressRequest=request;
  const current=()=>form.isConnected && form.addressRequest===request;
  const status=form.querySelector("#ef-address-status");
  async function search(){
    if(!current()) return;
    status.textContent="Looking up addresses…";
    let items=[],failure;
    try{ items=await findEventAddresses(form,query); }
    catch(error){ failure=error; }
    if(!current()) return;
    form.addressRequest=null;
    const exact=EventAddress.exact(query,items);
    if(exact) return fillEventAddress(form,exact,true);
    const pasted=EventAddress.pasted(query);
    if(pasted) return fillEventAddress(form,{address:pasted,manual:true},true);
    const zipMatch=query.match(/^(.+?)\s*,?\s+(\d{5})$/);
    const zip=zipMatch && lookupZip(zipMatch[2]);
    if(!items.length && zip && !zipMatch[1].includes(",") && EventAddress.streetNumber.test(zipMatch[1])){
      let street=zipMatch[1].trim();
      for(const suffix of [zip.city+" "+zip.st,zip.city+" "+EventAddress.states[zip.st],zip.city]){
        if(street.toLowerCase().endsWith(" "+suffix.toLowerCase())){
          street=street.slice(0,-suffix.length).trim();
          break;
        }
      }
      const address={street,city:zip.city,state:zip.st,zip:zip.zip};
      if(EventAddress.valid(address)) return fillEventAddress(form,{address,manual:true},true);
    }
    if(!items.length){
      showLocality(form);
      status.textContent=failure ? "Address search is unavailable. Enter the details below." :
        "No match yet. Add a city or ZIP to your search, or complete the fields below.";
      return;
    }
    form.addressMatches=items;
    const list=form.querySelector("#ef-address-results");
    list.innerHTML=items.map(({address:a},i)=>`<li><button class="address-suggestion" type="button" data-act="chooseEventAddress" data-v="${i}">
      <strong>${esc(a.street)}</strong><span>${esc(a.city)}, ${esc(a.state)} ${esc(a.zip)}</span></button></li>`).join("");
    list.hidden=false;
    status.textContent=items.length===1 ? "Choose this address if it matches." : "Choose the correct city and ZIP code.";
  }
  // Reuse the pending search if Review is pressed before the typing pause ends.
  request.run=()=>request.promise ||= search();
  form.addressTimer=setTimeout(request.run,500);
}

function waitForEventAddress(form,proceed){
  const request=form.addressRequest;
  if(!request) return false;
  if(!request.continuing){
    request.continuing=true;
    clearTimeout(form.addressTimer);
    request.run().then(matched=>{
      if(matched && form.isConnected && form.addressSelection) proceed();
    });
  }
  return true;
}

function eventEditorStep(form, step){
  closeAddressResults(form);
  if(step===2 && !form.addressSelection && form.elements.street.value && form.querySelector("#ef-locality").hidden){
    suggestEventAddresses(form);
  }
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
  if(step===2 && delta>0 && waitForEventAddress(form,()=>moveEventEditor(form,delta))) return;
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
  const el=event.target;
  if(["ef-loc","ef-city","ef-state","ef-zip"].includes(el.id)){
    el.removeAttribute("aria-invalid");
    el.form.querySelector("#e-"+el.name).textContent="";
    if(!el.form.querySelector('[aria-invalid="true"]')) el.form.querySelector("#ef-err").textContent="";
  }
  if(el.id==="ef-loc") suggestEventAddresses(el.form);
  if(["ef-city","ef-state","ef-zip"].includes(el.id)){
    const form=el.form,selected=form.addressSelection;
    if(selected && selected.input===form.elements.street.value) form.elements.street.value=selected.address.street;
    closeAddressResults(form);
    form.addressSelection=null;
    if(el.id==="ef-zip" && !form.elements.city.value && !form.elements.state.value){
      const place=lookupZip(el.value);
      if(place){ form.elements.city.value=place.city; form.elements.state.value=place.st; }
    }
  }
});
document.addEventListener("keydown",event=>{
  const form=event.target.closest?.("#eventForm");
  const list=form?.querySelector("#ef-address-results");
  if(!list || list.hidden) return;
  const current=event.target.closest(".address-suggestion");
  if(!current && event.target.id!=="ef-loc") return;
  if(event.key==="Escape"){
    event.preventDefault();
    event.stopImmediatePropagation();
    closeAddressResults(form);
    form.elements.street.focus();
  }else if(["ArrowDown","ArrowUp"].includes(event.key)){
    event.preventDefault();
    const options=[form.elements.street,...list.querySelectorAll("button")];
    const position=options.indexOf(current || event.target);
    options[(position+(event.key==="ArrowDown"?1:-1)+options.length)%options.length].focus();
  }else if(event.key==="Enter" && !current){
    event.preventDefault();
    list.querySelector("button")?.focus();
  }
});
