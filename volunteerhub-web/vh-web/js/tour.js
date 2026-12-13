/*
 * tour.js
 * First-login guided tour. Each step opens one screen and shows a small card that
 * explains it. The tour starts automatically the first time each person logs in,
 * and can be replayed from Help (and from Profile for volunteers).
 */
"use strict";

const TOURS = {
  volunteer: [
    {view:"dashboard", title:"Welcome to VolunteerHub", text:"Home keeps your next shifts and recommendations together, with a quick view of verified service hours."},
    {view:"find", title:"Opportunities", text:"Search for an event, place, or cause. Add an optional city or town on your profile to unlock nearby results. Click a title for full details."},
    {view:"shifts", title:"Schedule & Hours", text:"See your upcoming shifts in a list or calendar. Use Past Events for your full history, or cancel a sign-up here if you can't make it."},
    {view:"hours", title:"Hours", text:"See verified hours and recent service, or choose Download CSV. Each club you belong to has its own tab with that club's requirement and progress."},
    {view:"news", title:"Discussions", text:"Message club members and event organizers, and read announcements. The number in the menu shows what's new."},
    {view:"dashboard", title:"Your profile and display", text:"Use the Profile link to update your details. Display settings has text size, light or dark theme, and high contrast. Help lets you replay this tour."},
  ],
  coordinator: [
    {view:"dashboard", title:"Welcome to VolunteerHub", text:"Event management → Overview shows tasks that need attention and the roster for your next events."},
    {view:"events", title:"Event management", text:"Create, copy, and edit shifts, and see sign-ups and waitlists. Switch to the calendar to see the month."},
    {view:"checkin", title:"Check-in", text:"On event day, mark each volunteer present or a no-show. Hours are credited automatically, and you can add walk-ins."},
    {view:"volunteers", title:"People", text:"Find volunteers, see their hours and reliability, and download certificates. Site admins also get an Organizers tab to review new coordinators."},
    {view:"manage", title:"Clubs", text:"Under Clubs → Manage Clubs, create clubs like HOSA or NHS, share join codes, set hour requirements, approve logged hours, and choose officers."},
    {view:"reports", title:"Reports", text:"Hours and attendance by volunteer, event, month, or cause. Filter, then download, copy, or print."},
    {view:"news", title:"Discussions", text:"Post announcements to everyone, or only to the people signed up for one event."},
    {view:"settings", title:"Settings", text:"Your organization's name, home ZIP code, and volunteer waiver. They show up across the whole site."},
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
