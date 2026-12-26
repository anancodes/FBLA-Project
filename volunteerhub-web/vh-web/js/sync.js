/* One server-confirmed state per Firestore subscription. An error closes only its listener. */
"use strict";

const feedLabels = {
  bookings:"your booked shifts", events:"opportunities", regs:"shift registrations", rosters:"event rosters", clubs:"clubs", memberships:"your club memberships",
  hourLogs:"service hours", notices:"personal updates", announcements:"announcements",
  targetedAnnouncements:"event announcements", concerns:"reported concerns", organizers:"organizer verification",
  users:"member directory", clubEvents:"club shifts", clubMembers:"club rosters", clubHours:"club hours",
  clubCodes:"club join codes", invites:"guest links", settings:"organization settings", gmail:"Gmail connection", profile:"account profile",
};

const Sync = {
  feeds:new Map(), history:[], lastReport:new Map(),
  type(key){ return key.split(":")[0]; },
  watch(key, reference, receive, clear){
    this.remove(key);
    const feed = {key, reference, receive, clear};
    this.feeds.set(key, feed);
    this.listen(feed);
  },
  listen(feed){
    const attempt = Symbol();
    feed.attempt = attempt;
    feed.stop?.();
    clearTimeout(feed.timer);
    feed.status = "loading";
    feed.show = false;
    clearTimeout(feed.buffer);
    feed.buffer = setTimeout(() => {
      if (feed.attempt !== attempt || feed.status === "ready") return;
      feed.show = true;
      Cloud.later();
    },LOADING_DELAY);
    feed.timer = setTimeout(() => {
      if (feed.attempt !== attempt) return;
      feed.status = "slow";
      Cloud.later();
      feed.timer = setTimeout(() => {
        if (feed.attempt !== attempt) return;
        feed.status = "timeout";
        this.report("read", feed.key, {code:"deadline-exceeded"});
        Cloud.later();
      }, LOAD_RECOVERY_DELAY - SLOW_LOADING_DELAY);
    }, SLOW_LOADING_DELAY);
    const fail = error => {
      if (feed.attempt !== attempt) return;
      clearTimeout(feed.timer);
      feed.attempt = null;
      feed.status = "error";
      this.report("read", feed.key, error);
      if (DB.live && requiredFeeds(ui.view, Cloud.me?.role).includes(this.type(feed.key))){
        closeModal(false); if (confirmation) closeConfirmation(false);
      }
      feed.clear();  // discard records when the server withdraws access
      Cloud.later();
    };
    const list=typeof feed.reference.limit==="function";
    const pageSize=100;
    const reference=list?feed.reference.limit(pageSize):feed.reference;
    feed.pages ||= [];
    feed.stop = reference.onSnapshot({includeMetadataChanges:true}, snapshot => {
      if (feed.attempt !== attempt) return;
      // An empty cache snapshot cannot establish that the organization has no records.
      if (snapshot.metadata.fromCache && feed.status !== "ready") return;
      clearTimeout(feed.timer);
      feed.status = "ready";
      try {
        if(!list) feed.receive(snapshot);
        else {
          feed.head=snapshot.docs;
          const last=feed.head.at(-1);
          if(feed.anchor!==last?.id){
            feed.anchor=last?.id;
            feed.pages=[];
            feed.more=feed.head.length===pageSize;
          }
          feed.receive({docs:[...feed.head,...feed.pages]});
        }
      }
      catch { fail({code:"data-loss"}); return; }
      Cloud.later();
    }, fail);
  },
  async next(key){
    const feed=this.feeds.get(key);
    if(!feed?.more || feed.busy) return;
    const attempt=feed.attempt, anchor=feed.anchor;
    feed.busy=true;
    Cloud.later();
    try{
      const after=feed.pages.at(-1)||feed.head.at(-1);
      const snapshot=await feed.reference.startAfter(after).limit(100).get({source:"server"});
      if(feed.attempt!==attempt || anchor!==feed.anchor) return;
      feed.pages.push(...snapshot.docs);
      feed.more=snapshot.docs.length===100;
      feed.receive({docs:[...feed.head,...feed.pages]});
    }catch(err){
      if(feed.attempt===attempt){
        if(err.code==="permission-denied"){feed.pages=[]; feed.clear();}
        toast(Cloud.friendly(err),"bad");
      }
    }finally{ feed.busy=false; Cloud.later(); }
  },
  pageControls(){
    if(!DB.live) return "";
    const feeds=[...this.feeds.values()].filter(f=>f.status==="ready" && f.more);
    return feeds.map(f=>`<button class="btn secondary sm" data-act="moreRecords" data-id="${esc(f.key)}" ${f.busy?"disabled":""}>${f.busy?"Loading":"Load more"} ${esc(feedLabels[this.type(f.key)]||"records")}</button>`).join("");
  },
  remove(key){
    const feed = this.feeds.get(key);
    if (!feed) return;
    feed.attempt = null;
    clearTimeout(feed.buffer);
    clearTimeout(feed.timer);
    feed.stop?.();
    this.feeds.delete(key);
  },
  workspaceReset(){
    for (const key of this.feeds.keys()) if (key !== "settings") this.remove(key);
  },
  outstanding(types){
    return [...this.feeds.values()].filter(f => f.status !== "ready" && (!types || types.includes(this.type(f.key)) || types.includes(f.key)));
  },
  failed(feed){ return feed.status === "error" || feed.status === "timeout"; },
  retry(types){
    for (const feed of this.outstanding(types)) if (this.failed(feed)) this.listen(feed);
    Cloud.later();
  },
  report(operation, source, error){
    const type = this.type(source);
    const collection = Object.hasOwn(feedLabels, type) ? type : "service";
    const raw = String(error?.code || "unknown").replace(/^firestore\//, "");
    const code = /^[a-z][a-z/-]{0,55}$/.test(raw) ? raw : "unknown";
    const key = [operation, collection, code].join("|"), now = Date.now();
    if (now - (this.lastReport.get(key) || 0) < 60000) return;
    this.lastReport.set(key, now);
    const detail = {operation, collection, code};
    this.history = [{time:now, ...detail}, ...this.history].slice(0,20);
    console.warn("VolunteerHub request failed", detail);
    this.performance().then(perf => {
      if (!perf) return;
      const trace = perf.trace("workspace_request_failure");
      trace.record(now, 1, {attributes:detail, metrics:{failures:1}});
    }).catch(() => {}); // Monitoring never changes the outcome of a user operation.
  },
  performance(){
    if (!window.FIREBASE_CONFIG?.appId || window.FIREBASE_EMULATOR || !window.firebase?.apps?.length) return Promise.resolve(null);
    if (!this.perf) this.perf = new Promise(resolve => {
      const script = document.createElement("script");
      script.src = FIREBASE_SDK + "firebase-performance-compat.js";
      script.integrity = "sha384-kxSf+N88fvVSHQe6JeR5vUnBWtc9/Bx+FMtgWCpqGG7i0Uw3f3nYhhEAJBStpL0E";
      script.crossOrigin = "anonymous";
      script.onload = () => { try { const perf = firebase.performance(); perf.instrumentationEnabled = false; resolve(perf); } catch { resolve(null); } };
      script.onerror = () => { this.perf = null; resolve(null); };
      document.head.appendChild(script);
    });
    return this.perf;
  },
};

// These screens make decisions from counts, attendance, membership or capacity.
// Other subscriptions can fail or remain pending without hiding the screen.
function requiredFeeds(view, role){
  const schedule = ["events","regs","memberships","clubEvents","bookings"];
  const service = [...schedule,"hourLogs","clubs"];
  if (clubHoursRoute(view)) return service;
  switch (view){
    case "dashboard": return [...service,"clubHours"];
    case "find": case "shifts": return schedule;
    case "events": return ["events","clubs","memberships","clubEvents"];
    case "hours": return service;
    case "hour-alerts":
    case "members": return ["clubs","memberships"];
    case "clubs": return service;
    case "manage": return ["clubs","memberships","clubMembers","concerns"];
    case "organizers": return ["users"];
    case "updates": return ["clubs","memberships",...requiredFeeds("news",role)];
    case "news": return role === "coordinator" || DB.isVerifiedCoordinator()
      ? ["announcements","targetedAnnouncements","events","regs","users","notices","rosters"]
      : ["announcements","targetedAnnouncements","notices"];
    case "settings": return ["settings"];
    default: return [];
  }
}
