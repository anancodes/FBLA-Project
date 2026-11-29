/* Scroll position selects one of 120 forward-only frames. Keep compressed frames
   ready and decode only the current neighborhood to bound mobile memory use. */
"use strict";

const LANDING_FRAMES = 120;

function landingFrames(canvas, context, onUnavailable){
  const abort = new AbortController();
  const pending = new Set(Array.from({length:LANDING_FRAMES},(_,i) => i));
  const blobs = new Map(), decoded = new Map(), missing = new Set();
  let target = 0, drawn = -1, decoding = false;

  function nearest(indices){
    let best;
    for (const i of indices){
      if (best === undefined || Math.abs(i-target) < Math.abs(best-target)) best = i;
    }
    return best;
  }
  function draw(force = false){
    const index = missing.has(target) ? nearest(decoded.keys()) : target;
    const bitmap = decoded.get(index) || (force && decoded.get(drawn));
    if (!bitmap || (!force && drawn === index)) return;
    const scale = Math.max(canvas.width/bitmap.width,canvas.height/bitmap.height);
    const w = bitmap.width * scale, h = bitmap.height * scale;
    context.drawImage(bitmap,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
    if (decoded.has(index)) drawn = index;
    canvas.dataset.frame = String(drawn+1);
  }
  async function decode(){
    if (decoding || abort.signal.aborted) return;
    decoding = true;
    try {
      while (!abort.signal.aborted){
        const candidates = [target,target+1,target-1,target+2,target-2];
        if (missing.has(target)) candidates.unshift(nearest(blobs.keys()));
        const i = candidates.find(i => blobs.has(i) && !decoded.has(i));
        if (i === undefined) break;
        try {
          const image = await createImageBitmap(blobs.get(i));
          if (abort.signal.aborted){ image.close(); return; }
          decoded.set(i,image);
          draw();
          for (const [key,old] of decoded){
            if (Math.abs(key-target)>4 && key!==drawn){ old.close(); decoded.delete(key); }
          }
        } catch {
          missing.add(i); blobs.delete(i);
        }
      }
    } finally { decoding = false; }
    if (missing.size === LANDING_FRAMES) onUnavailable();
  }
  async function preload(){
    while (pending.size && !abort.signal.aborted){
      const i = nearest(pending);
      pending.delete(i);
      try {
        const url = "frames/frame_" + String(i+1).padStart(4,"0") + ".webp";
        const response = await fetch(url,{signal:abort.signal,cache:"force-cache"});
        if (!response.ok) throw new Error(String(response.status));
        const blob = await response.blob();
        if (abort.signal.aborted) return;
        blobs.set(i,blob);
      } catch {
        if (abort.signal.aborted) return;
        missing.add(i);
      }
      decode();
    }
  }
  for (let worker=0;worker<4;worker++) preload();
  return {
    select(progress){ target = Math.round(progress*(LANDING_FRAMES-1)); draw(); decode(); },
    resize(){
      const {width,height} = canvas.getBoundingClientRect();
      const density = Math.min(devicePixelRatio || 1,2,1920/Math.max(width,height,1));
      const w = Math.max(1,Math.round(width*density)), h = Math.max(1,Math.round(height*density));
      if (canvas.width !== w || canvas.height !== h){ canvas.width=w; canvas.height=h; draw(true); }
    },
    dispose(){
      abort.abort();
      decoded.forEach(bitmap => bitmap.close()); decoded.clear(); blobs.clear();
      canvas.width=1; canvas.height=1; delete canvas.dataset.frame;
    }
  };
}

let landingMotion;
function updateLandingMotion(page){
  const track = page?.querySelector(".portal-track");
  if (track && landingMotion?.track === track){ landingMotion.attach(page); return; }
  landingMotion?.dispose();
  landingMotion = null;
  if (!track) return;

  const stage = track.querySelector(".portal-stage"), canvas = track.querySelector("canvas");
  const actions = track.querySelector(".landing-actions");
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const embedded = track.querySelector("img").src.startsWith("data:") || location.protocol === "file:";
  const controller = new AbortController(), options = {signal:controller.signal};
  let frames, trigger, lenis, header, context, failed = false;

  function setProgress(progress){
    frames.select(progress);
    stage.style.setProperty("--travel",progress);
    const opacity = Math.max(0,1-progress/.34);
    stage.style.setProperty("--copy-opacity",opacity);
    actions.inert = opacity === 0 && !actions.contains(document.activeElement);
  }
  const tick = seconds => lenis.raf(seconds*1000);
  function stop(){
    trigger?.kill(); trigger = null;
    if (lenis){ gsap.ticker.remove(tick); lenis.stop(); lenis.destroy(); lenis = null; }
    frames?.dispose(); frames = null;
    page.classList.remove("motion-enabled");
    stage.style.removeProperty("--travel"); stage.style.removeProperty("--copy-opacity"); actions.inert=false;
  }
  function configure(){
    const allowed = !failed && !embedded && !preference.matches && !navigator.connection?.saveData &&
      window.gsap && window.ScrollTrigger && window.Lenis && window.createImageBitmap;
    if (!allowed){ stop(); return; }
    if (frames) return;
    context = canvas.getContext("2d");
    if (!context) return;
    page.classList.add("motion-enabled");
    frames = landingFrames(canvas,context,() => { failed=true; stop(); });
    frames.resize();
    gsap.registerPlugin(ScrollTrigger);
    lenis = new Lenis({lerp:.14,syncTouch:false});
    lenis.on("scroll",ScrollTrigger.update);
    gsap.ticker.add(tick);
    trigger = ScrollTrigger.create({
      trigger:track, start:() => "top top+=" + header.offsetHeight,
      end:() => "+=" + Math.max(1,track.offsetHeight-stage.offsetHeight),
      onRefresh:self => setProgress(self.progress), onUpdate:self => setProgress(self.progress)
    });
    setProgress(trigger.progress);
  }
  const size = new ResizeObserver(() => {
    page.style.setProperty("--mast-height",header.offsetHeight+"px");
    frames?.resize(); trigger?.refresh();
  });
  const arrivals = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries){
      if (!isIntersecting) continue;
      if (frames) target.animate([{transform:"translateY(12px)",opacity:.75},{}],{duration:420,easing:"ease-out"});
      arrivals.unobserve(target);
    }
  });
  function attach(next){
    page=next; header=page.querySelector("header");
    page.style.setProperty("--mast-height",header.offsetHeight+"px");
    page.classList.toggle("motion-enabled",Boolean(frames));
    size.disconnect(); size.observe(header); size.observe(stage);
    arrivals.disconnect();
    page.querySelectorAll(".landing-steps li,.landing-audiences").forEach(el => arrivals.observe(el));
  }
  preference.addEventListener("change",configure,options);
  navigator.connection?.addEventListener("change",configure,options);
  attach(page); configure();
  landingMotion = {track,attach,dispose(){ controller.abort(); size.disconnect(); arrivals.disconnect(); stop(); }};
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
