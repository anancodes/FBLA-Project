/*
 * cloud.js
 * Live mode: connects VolunteerHub to a Firebase project so everyone shares the same data.
 *   - Firebase Authentication handles accounts and passwords (this site never sees them).
 *   - Cloud Firestore stores users, events, sign-ups, announcements, notices, and concerns.
 *   - Live listeners (onSnapshot) push changes from other devices into `state` instantly.
 *   - firestore.rules decides who may read or change what; the app mirrors those rules
 *     in DB.canManageReg() so it never tries something the database will refuse.
 * Account access on the hosted site requires a working Firebase connection.
 */
"use strict";

const FIREBASE_SDK = "https://www.gstatic.com/firebasejs/10.14.1/";
const FIREBASE_SCRIPTS = {
  "firebase-app-compat.js":"sha384-ZaR6mWzmJtrRibZ1Vm7SoHFr8OXjyAuGAXalGDKqbxFT18oi/z+oZLIRFkpeNor1",
  "firebase-auth-compat.js":"sha384-I1LYojsZ5RM1cOda44Z2h42Qa6YfsQ1XkXxREnhp4ueYBR/4d1pG1K+NZM537Vsj",
  "firebase-firestore-compat.js":"sha384-Ke0FJhH7LyRqDxZ0wt+/OXV38yfQVu7g9VPEEGjYmB4RVOY/ta04uecRhsMwT7V3",
};
const FIREBASE_APP_CHECK_INTEGRITY = "sha384-Tsd7RAB2e2isM7pHHNFd4hZbrHBtszy6x4HCQqkLDM7PTHvRAjrMZKBOP2ntQDqc";
const clean = obj => JSON.parse(JSON.stringify(obj));   // Firestore rejects "undefined" values

const Cloud = {
  enabled:false,     // Firebase settings are filled in
  ready:false,       // we know whether someone is signed in
  online:typeof navigator !== "undefined" ? navigator.onLine : true,
  auth:null, fs:null, verificationUser:null, verificationSentAt:0,
  previewProfile:null, needsProfile:false, creatingProfile:false,
  clubEvents:new Map(), announcementParts:{general:[], targeted:[]},
  loadPhase:"", loadStatus:"", loadTimers:[], retryAt:0,
  authEpoch:0, pendingWrites:new Map(),
  meSub:null, roleKey:"", me:null,
  data:{users:[], events:[], regs:[], announcements:[], notices:[], concerns:[], clubs:[], memberships:[], hourLogs:[], clubCodes:{}, invites:[]},
  parts:{coords:[], all:null},
  club:{key:"", subs:[], myM:[], myL:[], allM:null, allL:null, m:{}, l:{}},   // club data: yours + clubs you manage
  org:null,

  emptyState(){
    return emptyWorkspace(this.org);
  },

  workspaceURL(){
    const project = window.FIREBASE_CONFIG?.projectId;
    return window.VOLUNTEERHUB_WORKSPACE_URL ||
      (project && !window.FIREBASE_EMULATOR ? "https://us-central1-" + project + ".cloudfunctions.net/volunteerWorkspace" : "");
  },
  // Include attestation even on guest links. A slow SDK must never dispatch a
  // write after the user was told the request had timed out.
  async post(url,data,{publicAccess=false,read=false}={}){
    const controller = new AbortController(), user = this.auth?.currentUser, epoch = this.authEpoch;
    let timer, sent = false;
    const unavailable = () => ({retryable:true,unconfirmed:sent && !read,workspaceMessage:sent && !read
      ? "We couldn’t confirm this change. Check your records before trying again."
      : "Couldn’t reach VolunteerHub. Check your connection and try again."});
    const perform = async () => {
      const headers = {"Content-Type":"application/json"};
      if (!publicAccess){
        if (!user) throw {workspaceMessage:"Sign in to continue."};
        headers.Authorization = "Bearer " + await user.getIdToken();
      }
      if (!window.FIREBASE_EMULATOR){
        if (!window.FIREBASE_APP_CHECK_SITE_KEY){
          throw {workspaceMessage:"Live setup is in progress. You can use the demo on the sign-up page."};
        }
        if (!await this.appCheckReady) throw unavailable();
        headers["X-Firebase-AppCheck"] = (await firebase.appCheck().getToken(false)).token;
      }
      if (controller.signal.aborted || (!publicAccess && (epoch !== this.authEpoch || this.auth.currentUser?.uid !== user.uid))){
        throw unavailable();
      }
      sent = true;
      const response = await fetch(url,{method:"POST",headers,body:JSON.stringify(data),signal:controller.signal,
        cache:"no-store",redirect:"error",credentials:"omit"});
      if (response.status === 429) throw {retryable:true,workspaceMessage:"Too many requests. Wait a minute and try again."};
      if (response.status >= 500) throw unavailable();
      const result = await response.json();
      if (!response.ok) throw {workspaceMessage:result.error || "Couldn’t complete this request."};
      return result;
    };
    try {
      return await Promise.race([perform(),new Promise((_,reject)=>{
        timer = setTimeout(()=>{ controller.abort(); reject(unavailable()); },read ? 20000 : 35000);
      })]);
    } catch(error){
      if (error?.workspaceMessage || error?.code?.startsWith?.("auth/")) throw error;
      throw unavailable();
    } finally { clearTimeout(timer); }
  },
  async workspace(action, data = {}, {publicAccess = false} = {}){
    const config = this.workspaceURL();
    if (!config) throw {workspaceMessage:"The workspace service is unavailable."};
    const read = ["positions","myEvents","clubAnnouncementList","eventPreview","ready"].includes(action);
    return this.post(config + "/" + action,data,{publicAccess,read});
  },

  /* ----- Start up ----- */
  boot(){
    const cfg = window.FIREBASE_CONFIG;
    this.enabled = true;
    state = this.emptyState();
    this.appCheckReady = new Promise(resolve => { this.signalAppCheck = resolve; });
    this.startLoad("session");
    if (!cfg?.apiKey){ this.loadFailed(); return; }
    const files = Object.keys(FIREBASE_SCRIPTS);
    if (window.FIREBASE_APP_CHECK_SITE_KEY) files.push("firebase-app-check-compat.js");
    let i = 0;
    const next = () => {
      if (i === files.length){
        this.init(cfg).catch(err => this.loadFailed(err));
        return;
      }
      const s = document.createElement("script");
      const file = files[i++];
      s.src = (window.FIREBASE_SDK_BASE || FIREBASE_SDK) + file;
      if (!window.FIREBASE_SDK_BASE){
        s.integrity = FIREBASE_SCRIPTS[file] || FIREBASE_APP_CHECK_INTEGRITY;
        s.crossOrigin = "anonymous";
      }
      s.onload = next; s.onerror = () => this.loadFailed();
      document.head.appendChild(s);
    };
    next();
    window.addEventListener("online", () => { this.online = true; this.showSync(); });
    window.addEventListener("offline", () => {
      this.online = false; this.showSync();
      if (DB.live && !this.loadPhase) toast("You’re offline. Reconnect to confirm any pending changes.");
    });
  },
  startLoad(phase){
    this.clearLoad();
    this.loadPhase = phase;
    this.loadDenied = false;
    this.loadStatus = "starting";
    this.loadTimers = [
      setTimeout(() => { this.loadStatus = "loading"; this.renderLoad(); }, LOADING_DELAY),
      setTimeout(() => { this.loadStatus = "slow"; this.renderLoad(); }, SLOW_LOADING_DELAY),
      setTimeout(() => this.loadFailed(), LOAD_RECOVERY_DELAY),
    ];
    this.renderLoad();
  },
  clearLoad(){
    this.loadTimers.forEach(clearTimeout);
    this.loadTimers = [];
    this.loadPhase = this.loadStatus = "";
  },
  renderLoad(){
    if (!$("#app").firstElementChild || this.auth?.currentUser || ui.authMode !== "landing") render();
  },
  loadFailed(err){
    if (this.loadPhase === "session") this.signalAppCheck?.(false);
    this.loadTimers.forEach(clearTimeout);
    this.loadStatus = "retry";
    this.loadDenied = err?.code === "permission-denied";
    Sync.report("read", this.loadPhase === "profile" ? "profile" : "session", err || {code:"deadline-exceeded"});
    this.renderLoad();
  },
  retryLoad(){
    if (this.loadStatus !== "retry" || Date.now() < this.retryAt) return;
    this.retryAt = Date.now() + 3000;
    if (this.loadPhase === "session") return location.reload();
    this.onAuth(this.auth.currentUser);
    document.getElementById("page-title")?.focus({preventScroll:true});
    setTimeout(() => { if (this.loadStatus === "retry") this.renderLoad(); }, 3000);
  },
  async init(cfg){
    if (!firebase.apps?.length) firebase.initializeApp(cfg);
    if (window.FIREBASE_APP_CHECK_SITE_KEY){
      const provider = new firebase.appCheck.ReCaptchaEnterpriseProvider(window.FIREBASE_APP_CHECK_SITE_KEY);
      firebase.appCheck().activate(provider, true);
    }
    this.signalAppCheck?.(true);
    this.auth = firebase.auth(); this.fs = firebase.firestore();
    // Long polling also works through school networks that buffer streaming responses.
    if (!window.FIREBASE_EMULATOR && this.fs.settings) this.fs.settings({experimentalForceLongPolling:true});
    if (window.FIREBASE_EMULATOR) window.FIREBASE_EMULATOR(this.auth, this.fs);   // used only for testing
    // Guests have no password, so their pass must survive closing the tab. Everyone else signs in per tab.
    let guest = false; try { guest = localStorage.getItem(GUEST_FLAG) === "1"; } catch(e){}
    await this.auth.setPersistence(firebase.auth.Auth.Persistence[guest ? "LOCAL" : "SESSION"]);
    // Do not persist live personal records on a shared device. Clear the old version's cache when possible.
    await this.fs.clearPersistence().catch(err => Sync.report("cache", "service", err));
    // Only the published organization settings are public.
    const applyOrg = data => {
      this.org = data;
      if (!this.previewProfile && !ui.demo) state.org = this.emptyState().org;
      this.later();
    };
    Sync.watch("settings", this.fs.doc("settings/org"), doc => applyOrg(doc.exists ? doc.data() : null), () => applyOrg(null));
    this.auth.onAuthStateChanged(user => this.onAuth(user), err => this.loadFailed(err));
  },

  /* ----- Signed in / signed out ----- */
  async onAuth(user){
    const epoch = ++this.authEpoch;
    this.ready = true;
    // The sample workspace stays on screen; the real sign-in state is picked up when the demo ends.
    if (ui.demo){ this.clearLoad(); return; }
    this.detach();
    clearTimeout(this.profileProbe);
    if (this.meSub){ this.meSub(); this.meSub = null; }
    this.me = null; this.previewProfile = null; this.needsProfile = false; this.roleKey = ""; DB.live = false;
    this.pendingWrites = new Map();
    this.verificationUser = user && !user.isAnonymous && !user.emailVerified ? user : null;   // guests have no email to verify
    this.clearLoad();
    this.data = {users:[], events:[], regs:[], announcements:[], notices:[], concerns:[], clubs:[], memberships:[], hourLogs:[], clubCodes:{}, invites:[]};
    this.parts = {coords:[], all:null};
    closeModal(false);
    state = this.emptyState();
    Sync.history = []; Sync.lastReport.clear();
    ui.tour = null; ui.newsSeen = ui.newNotices = null;
    ui.disclosures.clear();
    ui.clubDraft = null;
    ui.tour = null;
    if (!user){ render(); return; }
    this.startLoad("profile");
    const ref = this.fs.collection("users").doc(user.uid);
    if (this.verificationUser){
      // Illustrative activity needs just the saved role. A short server request also works
      // on connections that delay Firestore's long-lived listener.
      this.fs.runTransaction(tx => tx.get(ref)).then(snapshot => {
        if (this.authEpoch !== epoch || this.verificationUser !== user || this.previewProfile) return;
        if (snapshot.exists || !this.creatingProfile) this.showAccountProfile(user, snapshot.exists ? snapshot.data() : null);
      }, error => {
        if (this.authEpoch === epoch && !this.previewProfile && !this.creatingProfile) this.loadFailed(error);
      });
      return;
    }
    if (!user.isAnonymous && user.getIdTokenResult){
      try {
        const token = await user.getIdTokenResult();
        if (!token.claims.email_verified) await user.getIdToken(true);
      } catch (err){ if (this.authEpoch === epoch) this.loadFailed(err); return; }
      if (this.authEpoch !== epoch) return;
    }
    const receive = d => {
      if (this.authEpoch !== epoch || this.auth.currentUser?.uid !== user.uid || d.metadata.hasPendingWrites || d.metadata.fromCache) return;
      clearTimeout(this.profileProbe);
      if (!d.exists){
        if (this.me){
          if (this.deletingUid !== user.uid) this.logout().catch(err => this.loadFailed(err));
        } else if (!this.creatingProfile){
          this.needsProfile = true; this.clearLoad(); render();
        }
        return;
      }
      this.needsProfile = false;
      const record = d.data();
      if (!record.name || (record.role && !["volunteer","coordinator"].includes(record.role))){
        this.detach(); this.me = null; DB.live = false; state = this.emptyState(); closeModal(false);
        this.startLoad("profile"); this.loadFailed({code:"invalid-profile"}); return;
      }
      const me = {...record, id:user.uid, email:user.email || record.email, name:record.name || "VolunteerHub member",
        skills:Array.isArray(record.skills) ? record.skills : [], availability:Array.isArray(record.availability) ? record.availability : []};
      const key = `${isOrganizationOrganizer(me)}|${!!me.verified}|${!!me.admin}`;
      // A guest who added an email and verified it: switch the profile to that email (see firestore.rules).
      if (me.guest && !user.isAnonymous && user.emailVerified && user.email && !d.metadata.fromCache && !this.finishingGuest){
        this.finishingGuest = true;
        d.ref.update({guest:false, email:user.email.toLowerCase()}).then(() => {
          try { localStorage.removeItem(GUEST_FLAG); } catch(e){}
          toast("Your hours are saved to your email. Sign in with it on any device.");
        }).catch(err => this.loadError("your account", err)).finally(() => { this.finishingGuest = false; });
      }
      this.me = me;
      if (key !== this.roleKey){
        this.roleKey = key;
        this.attach(me);
        if (isOrganizationOrganizer(me) && !d.metadata.fromCache) this.ensureOrganizer(me).catch(err => this.loadError("organizer listing", err));
      }
      this.mergeUsers();
    };
    this.meSub = ref.onSnapshot({includeMetadataChanges:true}, receive, err => {
      if (this.authEpoch !== epoch) return;
      clearTimeout(this.profileProbe);
      this.detach(); this.me = null; DB.live = false; state = this.emptyState();
      closeModal(false); this.startLoad("profile"); this.loadFailed(err);
    });
    // Some networks buffer the streaming connection. An authenticated server transaction
    // can establish the same profile first. Keep the listener for revocations and changes.
    this.profileProbe = setTimeout(() => {
      if (this.authEpoch !== epoch || this.me || this.needsProfile || this.loadStatus === "retry") return;
      this.fs.runTransaction(tx => tx.get(ref)).then(snapshot => {
        if (!this.me && !this.needsProfile && this.loadStatus !== "retry") receive(snapshot);
      }, err => {
        if (this.authEpoch === epoch && !this.me) Sync.report("read", "profile", err);
      });
    }, SLOW_LOADING_DELAY);
  },

  // Subscribe to what this person is allowed to see (matches firestore.rules).
  attach(me){
    this.detach();
    const fs = this.fs, coordLike = DB.isVerifiedCoordinator(me), scoped = !!this.workspaceURL();
    this.clearLoad();
    closeModal(false);
    state = this.emptyState();
    this.data = this.emptyState();
    this.parts = {coords:[], all:null};
    this.personalEvents = []; this.rosters = new Map(); this.bookingPositions = {};
    this.club = {key:"", myM:[], myL:[], allM:null, allL:null, m:{}, l:{}, subs:[]};
    this.mergeUsers();
    const watch = (key, query, onDocs) => {
      const set = onDocs || (docs => { this.data[key] = docs; this.apply(); });
      Sync.watch(key, query, snapshot => {
        const pending = this.pendingWrites.get(key);
        const previous = new Map(pending ? this.data[key].map(record => [String(record.id), record]) : []);
        set(snapshot.docs.map(doc => pending?.has(doc.id) && doc.metadata.hasPendingWrites
          ? previous.get(doc.id) : doc.data()).filter(Boolean));
      }, () => set([]));
    };
    // Only public events need the public organizer directory. Coordinators already have
    // the authorized member directory. An empty organization needs neither lookup.
    watch("events", coordLike && !scoped ? fs.collection("events") : fs.collection("events").where("clubId","==",null), docs => {
      this.data.events = docs;
      if (!coordLike && docs.length && !Sync.feeds.has("organizers")){
        watch("organizers", fs.collection("organizers").where("verified","==",true), organizers => {
          this.parts.coords = organizers.map(doc => ({...doc, role:"coordinator"}));
          this.mergeUsers();
        });
      } else if (!docs.length && Sync.feeds.has("organizers")){
        Sync.remove("organizers"); this.parts.coords = []; this.mergeUsers();
      }
      this.apply();
    });
    watch("regs", scoped ? fs.collection("regs").where("userId","==",me.id) : fs.collection("regs"), docs => {
      this.data.regs = docs;
      this.apply();
      if (scoped) this.queueBookings();
    });
    if (coordLike) watch("announcements", fs.collection("announcements"));
    else {
      const list = fs.collection("announcements");
      watch("announcements", list.where("audience", "==", "all"), docs => this.mergeAnnouncements("general", docs));
      watch("targetedAnnouncements", list.where("recipientIds", "array-contains", me.id), docs => this.mergeAnnouncements("targeted", docs));
    }
    watch("notices", fs.collection("notices").where("userId", "==", me.id));
    watch("concerns", me.admin ? fs.collection("concerns") : fs.collection("concerns").where("userId", "==", me.id));
    // Clubs: everyone sees the list. Verified coordinators see all memberships and logged hours;
    // students see their own, plus everything for clubs they manage (see syncClubSubs).
    watch("clubs", fs.collection("clubs"), docs => {
      this.data.clubs = docs;
      if (scoped) this.watchClubEvents();
      this.apply();
    });
    const C = this.club; C.key = ""; C.allM = C.allL = null; C.myM = []; C.myL = [];
    if (coordLike && !scoped){
      watch("memberships", fs.collection("memberships"), docs => { C.allM = docs; this.mergeClubs(); });
      watch("hourLogs", fs.collection("hourLogs"), docs => { C.allL = docs; this.mergeClubs(); });
    } else {
      watch("memberships", fs.collection("memberships").where("userId", "==", me.id), docs => {
        C.myM = docs;
        this.watchClubEvents();
        this.mergeClubs();
      });
      watch("hourLogs", fs.collection("hourLogs").where("userId", "==", me.id), docs => { C.myL = docs; this.mergeClubs(); });
    }
    if (coordLike) watch("users", fs.collection(me.admin || !scoped ? "users" : "directory"), docs => { this.parts.all = docs; this.mergeUsers(); });
    else this.parts.all = null;
  },
  detach(){
    Sync.workspaceReset();
    this.clubEvents.clear();
    this.rosters = new Map(); this.personalEvents = [];
    clearTimeout(this.bookingTimer);
    this.bookingKey = this.rankRequest = null;
    this.stopClubSubs();
    this.announcementParts = {general:[], targeted:[]};
  },

  mergeAnnouncements(part, docs){
    this.announcementParts[part] = docs;
    const announcements = [...this.announcementParts.general, ...this.announcementParts.targeted];
    this.data.announcements = [...new Map(announcements.map(doc => [doc.id, doc])).values()];
    this.apply();
  },

  watchClubEvents(){
    const ids = new Set(this.club.myM.map(membership => membership.clubId));
    if (this.workspaceURL()) for (const club of this.data.clubs){
      if (this.me.admin || (club.visibility === "public" && !club.archived)) ids.add(club.id);
    }
    for (const id of ids){
      if (this.clubEvents.has(id)) continue;
      const entry = {docs:[]};
      this.clubEvents.set(id, entry);
      const set = docs => { entry.docs = docs; this.apply(); };
      Sync.watch(`clubEvents:${id}`, this.fs.collection("events").where("clubId", "==", id),
        snapshot => {
          // A roster read checks its event on the server. Wait until the event write is acknowledged.
          const confirmed = new Map(entry.docs.map(e => [String(e.id),e]));
          set(snapshot.docs.map(doc => doc.metadata.hasPendingWrites ? confirmed.get(doc.id) : doc.data()).filter(Boolean));
        }, () => set([]));
    }
    for (const id of this.clubEvents.keys()){
      if (ids.has(id)) continue;
      Sync.remove(`clubEvents:${id}`);
      this.clubEvents.delete(id);
    }
  },

  // Combine your own club records with those of clubs you manage (no duplicates).
  mergeClubs(){
    this.collectClubData();
    this.apply();
  },
  collectClubData(){
    const C = this.club, byId = list => [...new Map(list.map(x => [x.id, x])).values()];
    this.data.memberships = C.allM || byId([...C.myM, ...Object.values(C.m).flat()]);
    this.data.hourLogs = C.allL || byId([...C.myL, ...Object.values(C.l).flat()]);
  },
  // When the clubs you manage change, listen to their members, hours, and join code.
  syncClubSubs(){
    if (!this.me) return;
    const clubs = managedClubs(this.me).sort((a,b) => a.id - b.id);
    const ids = clubs.filter(c => !isOpenClub(c)).map(c => c.id);
    const key = clubs.map(c => c.id + (isOpenClub(c) ? ":open" : "")).join(","), C = this.club;
    if (key === C.key) return;
    this.stopClubSubs(); C.key = key;
    this.data.clubCodes = Object.fromEntries(ids.filter(id => this.data.clubCodes[id]).map(id => [id, this.data.clubCodes[id]]));
    state.clubCodes = this.data.clubCodes;
    this.collectClubData();
    state.memberships = this.data.memberships;
    state.hourLogs = this.data.hourLogs;
    clubs.forEach(club => {
      const id = club.id;
      const watch = (type, ref, receive, clear) => {
        const key = type + ":" + id;
        C.subs.push(key);
        Sync.watch(key, ref, receive, clear);
      };
      if (!DB.isVerifiedCoordinator(this.me) || this.workspaceURL()){
        for (const [type, collection, target] of [["clubMembers","memberships",C.m],["clubHours","hourLogs",C.l]]){
          if (type === "clubHours" && isOpenClub(club)) continue;
          const set = docs => { target[id] = docs; this.mergeClubs(); };
          watch(type, this.fs.collection(collection).where("clubId","==",id),
            snapshot => set(snapshot.docs.map(doc => doc.data())), () => set([]));
        }
      }
      if (isOpenClub(club)) return;
      const setCode = code => {
        if (code) this.data.clubCodes[id] = code;
        else delete this.data.clubCodes[id];
        this.apply();
      };
      watch("clubCodes", this.fs.collection("clubSecrets").doc(String(id)),
        doc => setCode(doc.exists && doc.data().code), () => setCode(null));
    });
  },
  stopClubSubs(){ const C = this.club; C.subs.forEach(key => Sync.remove(key)); C.subs = []; C.m = {}; C.l = {}; C.key = ""; },
  mergeUsers(){
    const list = (this.parts.all || this.parts.coords).filter(u => !this.me || u.id !== this.me.id);
    this.data.users = this.me ? [this.me, ...list] : list;
    this.apply();
  },

  // Only authenticated organizational records enter the shared workspace.
  apply(){
    if (!this.me || ui.demo) return;
    const d = this.data, visible = [...d.events, ...[...this.clubEvents.values()].flatMap(entry => entry.docs)];
    const personal = (this.personalEvents || []).filter(event => d.regs.some(r => r.eventId === event.id && r.status !== "cancelled"));
    const events = [...new Map([...personal, ...visible].map(event => [event.id,event])).values()];
    const eventIds = new Set(events.map(e => e.id));
    const regs = [...new Map([...d.regs, ...[...(this.rosters || new Map()).values()].flat()].map(r => [r.id,r])).values()];
    Object.assign(state, {users:d.users, events, announcements:d.announcements, notices:d.notices, concerns:d.concerns,
      clubs:d.clubs, memberships:d.memberships, hourLogs:d.hourLogs, clubCodes:d.clubCodes, invites:d.invites,
      regs:regs.filter(r => eventIds.has(r.eventId))});       // ignore sign-ups for deleted events
    DB.live = !!this.me; state.session.userId = this.me ? this.me.id : null;
    if (DB.live && !this.loadPhase){
      this.syncClubSubs();
      if (this.workspaceURL()) this.syncRosters(visible);
    }
    this.later();
  },
  syncRosters(events){
    const ids = new Set(events.filter(canManageEvent).map(event => event.id));
    for (const id of this.rosters.keys()){
      if (ids.has(id)) continue;
      this.rosters.delete(id);
      Sync.remove("rosters:" + id);
    }
    for (const id of ids){
      if (this.rosters.has(id)) continue;
      this.rosters.set(id,[]);
      const receive = records => { this.rosters.set(id,records); this.apply(); };
      Sync.watch("rosters:" + id,this.fs.collection("regs").where("eventId","==",id), snapshot => {
        const confirmed = new Map(this.rosters.get(id).map(reg => [String(reg.id),reg]));
        receive(snapshot.docs.map(doc => doc.metadata.hasPendingWrites ? confirmed.get(doc.id) : doc.data()).filter(Boolean));
      }, () => receive([]));
    }
  },
  queueBookings(){
    const regs = this.data.regs.filter(r => r.status !== "cancelled");
    const key = regs.map(r=>r.eventId + ":" + r.status).sort().join(",");
    if (key === this.bookingKey) return; // Ignore cache metadata and unchanged registrations.
    this.bookingKey = key;
    const active = new Set(regs.map(r => r.eventId));
    this.personalEvents = this.personalEvents.filter(e => active.has(e.id));
    this.bookingPositions = {};
    clearTimeout(this.bookingTimer);
    Sync.remove("bookings");
    if (!regs.length) return;
    // Firestore remains the source for visible events. Only fetch the remaining
    // event details (for instance a private shift joined by link).
    const epoch = this.authEpoch;
    Sync.watch("bookings",{onSnapshot:(_,next,error)=>{
      let cancelled = false;
      this.bookingTimer = setTimeout(async ()=>{
        const current = () => !cancelled && this.authEpoch === epoch && key === this.bookingKey;
        const visible = new Set([...this.data.events,...[...this.clubEvents.values()].flatMap(entry => entry.docs)].map(e=>e.id));
        const missing = [...active].filter(id => !visible.has(id));
        const waiting = regs.filter(r => r.status === "waitlist").map(r=>r.eventId);
        const events = [], positions = {};
        try {
          for (let i=0; i<Math.max(missing.length,waiting.length); i+=50){
            if (!current()) return;
            const [page,ranks] = await Promise.all([
              i<missing.length ? this.workspace("myEvents",{eventIds:missing.slice(i,i+50)}) : [],
              i<waiting.length ? this.workspace("positions",{eventIds:waiting.slice(i,i+50)}) : {},
            ]);
            events.push(...page);
            Object.assign(positions,ranks);
          }
          if (current()) next({metadata:{fromCache:false},events,positions});
        } catch(err){ if (current()) error(err); }
      },200);
      return () => { cancelled = true; clearTimeout(this.bookingTimer); };
    }}, result => {
      this.personalEvents = result.events;
      this.bookingPositions = result.positions;
      this.apply();
    }, () => { this.personalEvents = []; this.apply(); });
  },
  later(){
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { render(); this.autoPromote(); }, 30);
  },

  // Keeps every upcoming event consistent after each live update:
  //  1. If two people took the last spot at the same moment, move the later one to the waitlist.
  //  2. If a spot opened while someone was offline, fill it from the waitlist.
  // Volunteers can only change their own sign-ups; managers can change any for their events.
  autoPromote(){
    if (!DB.live || this.workspaceURL() || !this.online || this.loadPhase || Sync.outstanding(requiredFeeds("shifts")).length || this.pendingWrites.size || this.promoting || !currentUser()) return;
    this.promoting = true;
    try {
      const upcoming = state.events.filter(e => e.date >= TODAY);
      upcoming.filter(e => spotsLeft(e) < 0).forEach(e => fixOverbooking(e));
      upcoming.filter(e => spotsLeft(e) > 0 && waitlistFor(e.id).length).forEach(e => fillFromWaitlist(e));
    }
    finally { this.promoting = false; }
  },

  /* ----- Writing ----- */
  commit(coll, changes){
    const batch = this.fs.batch();
    for (const {id, fields, record} of changes){
      const ref = this.fs.collection(coll).doc(String(id));
      if (record) batch.set(ref, this.writeData(coll, record));
      else batch.update(ref, clean(fields));
    }
    const writes = this.pendingWrites;
    const pending = writes.get(coll) || new Map();
    for (const {id} of changes) pending.set(String(id), (pending.get(String(id)) || 0) + 1);
    writes.set(coll, pending);
    return batch.commit().catch(err => { Sync.report("write", coll, err); throw err; }).finally(() => {
      for (const {id} of changes){
        const key = String(id), count = pending.get(key) - 1;
        if (count) pending.set(key, count); else pending.delete(key);
      }
      if (!pending.size) writes.delete(coll);
    });
  },
  writeData(coll, record){
    const data = clean(record);
    if (coll === "regs") data.createdAt = firebase.firestore.FieldValue.serverTimestamp();
    return data;
  },
  write(coll, promise){
    const epoch = this.authEpoch;
    promise.catch(err => {
      if (this.authEpoch !== epoch) return;
      Sync.report("write", coll, err);
      toast(`That change didn't save. ${this.friendly(err)}`, "bad");
    });
  },
  set(coll, obj){ this.write(coll, this.fs.collection(coll).doc(String(obj.id)).set(this.writeData(coll, obj))); },
  update(coll, id, fields){ this.write(coll, this.fs.collection(coll).doc(String(id)).update(clean(fields))); },
  remove(coll, id){ this.write(coll, this.fs.collection(coll).doc(String(id)).delete()); },
  setOrg(org){ return this.fs.doc("settings/org").set(clean(org)); },
  // Join codes: clubSecrets shows managers the code; joinCodes lets members look one up.
  createClub(club, owner, code){
    if (this.workspaceURL()) return this.workspace("createClub",club);
    const batch = this.fs.batch();
    batch.set(this.fs.collection("clubs").doc(String(club.id)), clean(club));
    batch.set(this.fs.collection("memberships").doc(owner.id), clean(owner));
    if (!isOpenClub(club)){
      batch.set(this.fs.collection("clubSecrets").doc(String(club.id)), {code});
      batch.set(this.fs.collection("joinCodes").doc(code), {clubId:club.id});
    }
    return batch.commit();
  },
  setClubCode(clubId, code){
    const ref = this.fs.collection("clubSecrets").doc(String(clubId)), codes = this.fs.collection("joinCodes");
    return this.fs.runTransaction(async transaction => {
      const previous = await transaction.get(ref);
      transaction.set(ref, {code});
      transaction.set(codes.doc(code), {clubId});
      if (previous.exists) transaction.delete(codes.doc(previous.data().code));
    });
  },
  findClubByCode(code){
    return this.fs.collection("joinCodes").doc(code).get({source:"server"}).then(d => {
      if (!d.exists) throw {code:"not-found"};
      return d.data().clubId;
    });
  },

  /* ----- Accounts ----- */
  login(email, password){
    return this.auth.signInWithEmailAndPassword(email, password).then(() => { ui.view = "dashboard"; });
  },
  async signup(profile, password){
    // Avoid orphaned Auth users during the Pages → Functions release window.
    if (this.workspaceURL()){
      const ready = await this.workspace("ready",{},{publicAccess:true});
      if (ready.version !== 1) throw {workspaceMessage:"Account setup is temporarily unavailable. Try the demo on this page."};
    }
    this.creatingProfile = true;
    let user;
    try {
      ({user} = await this.auth.createUserWithEmailAndPassword(profile.email, password));
      ui.view = "dashboard";
      await this.saveNewProfile(user, profile);
    } catch (error) {
      if (user && this.auth.currentUser?.uid === user.uid){
        this.needsProfile = true; this.clearLoad(); render();
      }
      throw error;
    } finally {
      this.creatingProfile = false;
    }
  },
  async saveNewProfile(user, profile){
    const ref = this.fs.collection("users").doc(user.uid);
    // Retried setup or a second tab must keep the profile and role already saved.
    const saved = await this.fs.runTransaction(async transaction => {
      const existing = await transaction.get(ref);
      if (existing.exists) return existing.data();
      const record = clean({...profile, id:user.uid, email:user.email});
      transaction.set(ref, record);
      return record;
    });
    if (!user.emailVerified) this.showAccountProfile(user, saved);
  },
  showAccountProfile(user, profile){
    if (this.auth.currentUser?.uid !== user.uid || this.auth.currentUser.emailVerified) return;
    this.verificationUser = user;
    if (profile && !this.previewProfile){
      // Examples live only in memory. All Firebase writes require DB.live.
      state = seed();
      state.prefs = loadPrefs();
      const example = state.users.find(record => record.role === (isOrganizationOrganizer(profile) ? "coordinator" : "volunteer"));
      state.session.userId = example.id;
      example.toured = true;
    }
    this.previewProfile = profile?.guest ? {...profile, email:user.email} : profile;   // a guest adding an email
    this.needsProfile = !profile;
    this.clearLoad(); render();
  },
  resetPassword(email){
    return this.auth.sendPasswordResetEmail(email).catch(error => {
      if (error.code !== "auth/user-not-found") throw error;
    });
  },
  logout(){
    try { localStorage.removeItem(GUEST_FLAG); } catch(e){}
    return this.auth.signOut();
  },
  /* ----- Sample workspace (demo) ----- */
  // Opens the real workspace with fictional sample records. Nothing is read from or written to
  // Firebase while it is open; changes stay in this browser (see save() in store.js).
  enterDemo(){
    this.clearLoad();
    this.detach?.();
    this.me = null; this.previewProfile = null; this.needsProfile = false; this.verificationUser = null;
    ui.demo = true; DB.live = false;
    try { sessionStorage.setItem("volunteerhub-demo", "active"); } catch(e){}   // a refresh reopens the demo
    state = demoWorkspace();
    // Use the sample volunteer's existing schedule and club history. Publishing and
    // admin permissions here belong only to the isolated, fictional workspace.
    const demoUser = state.users.find(user => user.id === 2) || seed().users.find(user => user.id === 2);
    if (!state.users.includes(demoUser)) state.users.push(demoUser);
    Object.assign(demoUser, {organizer:true, verified:true, admin:true});
    state.session.userId = demoUser.id;
  },
  exitDemo(){
    ui.demo = false;
    try { sessionStorage.removeItem("volunteerhub-demo"); } catch(e){}
    state = OFFLINE_WORKBOOK && !this.enabled ? offlineState() : this.emptyState();
    if (this.auth) this.onAuth(this.auth.currentUser);
    else render();
  },
  // Keep a guest's records by attaching an email and password to the same sign-in.
  async upgradeGuest(email, password){
    const user = this.auth.currentUser;
    if (!user || !user.isAnonymous) throw {code:"guest/not-guest"};
    const result = await user.linkWithCredential(firebase.auth.EmailAuthProvider.credential(email, password));
    try { await this.sendVerification(result.user); } catch(e){}
    this.onAuth(result.user);          // shows "Verify your email"; the profile switches over after verification
  },
  async sendVerification(user = this.verificationUser){
    if (!user || (this.verificationSentUid === user.uid && Date.now() < this.verificationSentAt)) throw {code:"auth/verification-cooldown"};
    await user.sendEmailVerification({url:location.origin + location.pathname});
    this.verificationSentUid = user.uid;
    this.verificationSentAt = Date.now() + 60000;
    render();
  },
  async checkVerification(){
    const user = this.verificationUser;
    if (!user) return;
    await user.reload();
    if (!user.emailVerified) throw {code:"auth/email-not-verified"};
    await user.getIdToken(true);
    if (this.auth.currentUser?.uid === user.uid) this.onAuth(user);
  },
  organizerRecord(profile){
    return {id:profile.id, name:profile.name, org:profile.org || "", verified:!!profile.verified};
  },
  ensureOrganizer(profile){
    return this.fs.collection("organizers").doc(profile.id).set(this.organizerRecord(profile));
  },
  setOrganizerVerification(profile, fields){
    const batch = this.fs.batch();
    batch.update(this.fs.collection("users").doc(profile.id), fields);
    batch.set(this.fs.collection("organizers").doc(profile.id), this.organizerRecord({...profile, ...fields}));
    return batch.commit();
  },
  async deleteAccount(password, shifts){
    const user = this.auth.currentUser, guest = user.isAnonymous;
    if (!guest){
      await user.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(user.email, password));
      await user.getIdToken(true);
    }
    if (this.workspaceURL()) {
      for (const shift of shifts) await this.workspace("cancel",{eventId:shift.eventId});
    } else for (let i = 0; i < shifts.length; i += 100){
      await this.commit("regs", shifts.slice(i, i + 100).map(shift => ({id:shift.id, fields:{status:"cancelled"}})));
    }
    this.deletingUid = user.uid;
    try {
      await this.fs.collection("users").doc(user.uid).delete();
      try {
        await user.delete();
        try { localStorage.removeItem(GUEST_FLAG); } catch(e){}
        toast(guest ? "Your guest profile was deleted." : "Your sign-in and profile were deleted.");
      } catch (error) {
        await this.logout();
        toast(guest ? "Your guest profile was deleted." : "Your profile was deleted. Contact your site administrator to remove the remaining sign-in.", guest ? undefined : "bad");
      }
    } finally {
      this.deletingUid = null;
    }
  },

  /* ----- Messages ----- */
  friendly(err){
    if (err?.workspaceMessage) return err.workspaceMessage;
    const code = (err && err.code) || "";
    const map = {
      "auth/invalid-credential":"That email and password don't match.", "auth/wrong-password":"That email and password don't match.",
      "auth/user-not-found":"That email and password don't match.", "auth/invalid-email":"Enter a valid email, like name@example.org.",
      "auth/email-already-in-use":"Try signing in or requesting a password reset.",
      "auth/verification-cooldown":"Wait a minute between verification emails.",
      "auth/weak-password":"Choose a password that meets VolunteerHub's password policy.",
      "auth/password-does-not-meet-requirements":"Choose a password that meets VolunteerHub's password policy.",
      "auth/email-not-verified":"Your email is still unverified. Open the link in your inbox, then check again.",
      "auth/too-many-requests":"Too many tries. Wait at least 30 seconds before trying again.",
      "auth/network-request-failed":"You're offline. Check your internet connection and try again.",
      "auth/requires-recent-login":"For your security, log out, log back in, and then try again.",
      "guest/invite-invalid":"This link has expired or was turned off. Ask your coordinator for a new link or QR code.",
      "guest/not-guest":"This account already has an email.",
      "auth/credential-already-in-use":"That email already has a VolunteerHub account. Use a different email.",
      "auth/provider-already-linked":"This account already has an email.",
      "auth/operation-not-allowed":"Guest passes aren't turned on for this site yet. Ask your site administrator.",
      "auth/admin-restricted-operation":"Guest passes aren't turned on for this site yet. Ask your site administrator.",
      "permission-denied":"you don't have permission to do that.", "unavailable":"the database can't be reached right now.",
      "resource-exhausted":"VolunteerHub is busy. Try again in a moment.",
    };
    return map[code] || "VolunteerHub couldn't complete the request. Please try again.";
  },
  loadError(what, err){
    Sync.report("read", what === "organizer listing" ? "organizers" : what, err);
    if (what === "organizer listing") toast("Your public organizer listing could not be updated.", "bad");
  },
  showSync(){ this.later(); },
};

// A person ahead of you may leave without changing your own registration.
// Only refresh visible, current waitlists. Never re-read everyone's event details.
async function refreshWaitlist(){
  if (!DB.live || !Cloud.workspaceURL() || ui.view !== "shifts" || document.hidden ||
      !Cloud.online || Cloud.rankRequest || Sync.outstanding(["bookings","regs"]).length) return;
  const eventIds = Cloud.data.regs.filter(r=>r.status === "waitlist" && !eventHasEnded(eventById(r.eventId)))
    .map(r=>r.eventId).slice(0,50);
  if (!eventIds.length) return;
  const request = Cloud.rankRequest = Symbol(), key = Cloud.bookingKey;
  try {
    const ranks = await Cloud.workspace("positions",{eventIds});
    if (request !== Cloud.rankRequest || key !== Cloud.bookingKey) return;
    if (eventIds.some(id=>Cloud.bookingPositions[id] !== ranks[id])){
      Object.assign(Cloud.bookingPositions,ranks);
      Cloud.later();
    }
  } catch(error){ Sync.report("read","bookings",error); }
  finally { if (Cloud.rankRequest === request) Cloud.rankRequest = null; }
}
setInterval(refreshWaitlist,60000);
