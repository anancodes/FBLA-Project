/*
 * tour.js
 * First-login guided tour. Each step opens one screen and shows a small card that
 * explains it. The tour starts automatically the first time each person logs in,
 * and can be replayed from Help (and from Profile for volunteers).
 */
"use strict";

const TOURS = {
  volunteer: [
    {view:"dashboard",title:"Welcome to VolunteerHub",text:"Check your next shifts, club events and hours awaiting verification."},
    {view:"find",title:"Opportunities",text:"Search by name or cause. Open Search near to filter by ZIP code and distance."},
    {view:"shifts",title:"Schedule",text:"Review upcoming commitments and your three most recent shifts. Open a shift to add it to your calendar."},
    {view:"hours",title:"My hours",text:"See your verified service history or download it as a spreadsheet."},
    {view:"clubs",title:"Clubs",text:"Join with a code, log outside service and open a club’s tab to track your hours."},
    {view:"news",title:"Inbox",text:"Read announcements and shift updates. Use the email address on a club or event for individual questions."},
  ],
  coordinator: [
    {view:"manage",title:"Admin",text:"Create a club or accept a coordinator invitation here. Share the join code with members."},
    {view:"events",title:"Event management",text:"Choose a club to create a shift. Open its roster to check people in or mark a no-show."},
    {view:"members",title:"Members",text:"Review requests for credit and download member hours."},
    {view:"updates",title:"Send updates",text:"Post an announcement for your members."},
    {view:"settings",title:"Settings",text:"Edit your organization’s name, home ZIP code and description."},
  ],
};

function tourSteps(u){ return [...TOURS.volunteer, ...TOURS.coordinator.filter(step => step.view !== "dashboard" && step.view !== "news" && sectionOf(u,step.view))]; }
function focusTourStep(){ const title = document.getElementById("tour-title"); if (title) title.focus(); const nav = document.querySelector(".rail .tour-hl"); if (nav) nav.scrollIntoView({block:"nearest",inline:"nearest"}); }
function showTourStep(){ ui.view = tourSteps(currentUser())[ui.tour.i].view; render(); focusTourStep(); }
function startTour(){
  const u = currentUser(); if (!u) return;
  closeModal(false); ui.menu = false;
  ui.tour = {i:0,returnView:ui.view,returnFocusId:document.activeElement.id};
  showTourStep();
}
function tourStep(delta){
  if (!ui.tour) return;
  const i = ui.tour.i + delta;
  if (i >= tourSteps(currentUser()).length) return endTour();
  ui.tour.i = Math.max(0,i); showTourStep();
}
function endTour(){
  if (!ui.tour) return;
  const {returnView,returnFocusId} = ui.tour, u = currentUser();
  if (u && !u.toured) DB.update("users",u,{toured:true});
  ui.tour = null; ui.view = returnView; save(); render();
  const target = document.getElementById(returnFocusId) || $("#page-title") || $("#main"); if (target) target.focus();
}
function maybeStartTour(){ const u = currentUser(); if (u && !u.toured) startTour(); }
function tourCard(u){
  if (!ui.tour) return "";
  const steps = tourSteps(u), i = ui.tour.i, st = steps[i], last = i === steps.length-1;
  return `<section class="tour" aria-labelledby="tour-title"><h2 id="tour-title" tabindex="-1" aria-describedby="tour-text">${st.title}<span class="tour-step">Step ${i+1} of ${steps.length}</span></h2><p id="tour-text">${st.text}</p><div class="row"><button class="linkbtn small" data-act="tourEnd">Skip tour</button><span class="tour-spacer"></span>${i ? `<button class="btn secondary sm" id="tour-back" data-act="tourStep" data-v="-1">Back</button>` : ""}<button class="btn sm" id="tour-next" data-act="tourStep" data-v="1">${last ? "Finish" : "Next"}</button></div></section>`;
}
