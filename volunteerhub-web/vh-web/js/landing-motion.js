/* Native playback is independent of the scroll position. */
"use strict";

let detachLandingMotion;
function updateLandingMotion(page){
  detachLandingMotion?.();
  detachLandingMotion = null;
  if (!page) return;

  const video = page.querySelector(".portal-film video");
  const control = page.querySelector(".film-control");
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const embedded = page.querySelector(".portal-film img").src.startsWith("data:");
  const controller = new AbortController(), options = {signal:controller.signal};
  function label(){
    control.textContent = video.paused ? "Play background" : "Pause background";
  }
  function configure(){
    const allowed = !embedded && !preference.matches && !navigator.connection?.saveData && !video.error;
    control.hidden = !allowed;
    if (!allowed){
      video.pause();
      if (video.hasAttribute("src") && !video.error){ video.removeAttribute("src"); video.load(); }
      video.hidden = true;
      return;
    }
    if (!video.hasAttribute("src")) video.src = "images/garden-loop.mp4";
    video.muted = true;
    video.hidden = video.readyState < 2;
    if (document.hidden || video.dataset.paused === "true"){ video.pause(); label(); return; }
    video.play().catch(label);
  }
  control.addEventListener("click",()=>{
    video.dataset.paused = String(!video.paused);
    configure();
  },options);
  video.addEventListener("loadeddata",()=>{ video.hidden = preference.matches || !!navigator.connection?.saveData; },options);
  video.addEventListener("error",configure,options);
  video.addEventListener("playing",label,options);
  video.addEventListener("pause",label,options);
  preference.addEventListener("change",configure,options);
  navigator.connection?.addEventListener("change",configure,options);
  document.addEventListener("visibilitychange",configure,options);

  const header = page.querySelector("header");
  const size = new ResizeObserver(()=>page.style.setProperty("--mast-height",header.offsetHeight+"px"));
  size.observe(header);
  configure();
  detachLandingMotion = ()=>{ controller.abort(); size.disconnect(); };
}
