/* The opening film is paused. Scrolling selects a frame without taking over native scrolling. */
"use strict";

let landingMotion;
function updateLandingMotion(page){
  const track = page?.querySelector(".portal-track");
  const returning = track && track === landingMotion?.track;
  landingMotion?.dispose();
  landingMotion = null;
  if (!track) return;

  const stage = track.querySelector(".portal-stage");
  const video = track.querySelector("video");
  const header = page.querySelector("header");
  const embeddedPoster = track.querySelector("img").src.startsWith("data:");
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const controller = new AbortController();
  const options = {signal:controller.signal};
  let frame = 0, progress = 0, animated = false;

  function seek(){
    if (!animated || video.seeking || !Number.isFinite(video.duration) || !video.seekable.length) return;
    if (video.seekable.end(video.seekable.length - 1) === 0) return;
    const target = progress * Math.max(0, video.duration - 1 / 24);
    if (Math.abs(video.currentTime - target) > 1 / 48) video.currentTime = target;
  }
  function paint(){
    frame = 0;
    if (!animated) return;
    const distance = track.offsetHeight - stage.offsetHeight;
    const start = header.offsetHeight - track.getBoundingClientRect().top;
    progress = distance > 0 ? Math.min(1, Math.max(0, start / distance)) : 0;
    stage.style.setProperty("--travel",progress.toFixed(4));
    seek();
  }
  function schedule(){
    if (animated && !frame) frame = requestAnimationFrame(paint);
  }
  function layout(){
    page.style.setProperty("--mast-height",header.offsetHeight + "px");
    schedule();
  }
  function configure(){
    animated = !preference.matches && !navigator.connection?.saveData && !embeddedPoster && location.protocol !== "file:" && !video.error;
    page.classList.toggle("motion-enabled",animated);
    if (animated){
      if (!video.hasAttribute("src")) video.src = "images/pantry-scroll.mp4";
      video.preload = "auto";
    } else {
      page.getAnimations({subtree:true}).forEach(animation => animation.cancel());
      stage.style.removeProperty("--travel");
      video.classList.remove("has-frame");
      if (!video.error && video.hasAttribute("src")){ video.removeAttribute("src"); video.load(); }
    }
    layout();
  }
  video.addEventListener("loadedmetadata",schedule,options);
  video.addEventListener("loadeddata",() => { if (animated) video.classList.add("has-frame"); schedule(); },options);
  video.addEventListener("seeked",seek,options);
  video.addEventListener("error",configure,options);
  preference.addEventListener("change",configure,options);
  navigator.connection?.addEventListener("change",configure,options);
  window.addEventListener("scroll",schedule,{...options,passive:true});
  const size = new ResizeObserver(layout);
  size.observe(header); size.observe(stage);
  configure();
  if (animated && !returning && window.scrollY < header.offsetHeight){
    for (const leaf of track.querySelectorAll(".portal-leaf")){
      leaf.animate([{transform:"translateX(0)"},{}],{duration:1100,easing:"cubic-bezier(.2,.75,.2,1)"});
    }
  }
  const arrivals = new IntersectionObserver(entries => {
    for (const entry of entries){
      if (!entry.isIntersecting) continue;
      if (animated){
        const elements = entry.target.matches("li") ? [entry.target] : [...entry.target.children];
        elements.forEach((element,index) => element.animate([
          {transform:"translateY(14px)",opacity:.72},{transform:"none",opacity:1}
        ],{duration:460,delay:index*65,easing:"ease-out"}));
      }
      arrivals.unobserve(entry.target);
    }
  });
  page.querySelectorAll(".landing-steps li,.landing-audiences").forEach(element => arrivals.observe(element));
  landingMotion = {track,dispose(){
    controller.abort(); size.disconnect(); arrivals.disconnect(); cancelAnimationFrame(frame);
  }};
}

// Keep feedback visible even when an account link immediately replaces the page.
document.addEventListener("click",event => {
  const control = event.target.closest?.(".landing-page :is(a,button)");
  if (!control || !control.closest(".motion-enabled") || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const rect = control.getBoundingClientRect();
  const ripple = document.createElement("span");
  ripple.className = "portal-ripple";
  ripple.setAttribute("aria-hidden","true");
  ripple.style.left = (event.detail ? event.clientX : rect.left + rect.width / 2) + "px";
  ripple.style.top = (event.detail ? event.clientY : rect.top + rect.height / 2) + "px";
  document.body.append(ripple);
  const effect = ripple.animate([{transform:"scale(.15)",opacity:1},{transform:"scale(1.5)",opacity:0}],
    {duration:480,easing:"cubic-bezier(.16,.7,.3,1)"});
  effect.onfinish = effect.oncancel = () => ripple.remove();
},true);
