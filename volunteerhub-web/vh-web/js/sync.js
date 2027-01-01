/* One server-confirmed state per Firestore subscription. An error closes only its listener. */
"use strict";

const feedLabels = {
  bookings: "your booked shifts",
  events: "opportunities",
  regs: "shift registrations",
  rosters: "event rosters",
  clubs: "clubs",
  memberships: "your club memberships",
  hourLogs: "service hours",
  notices: "personal updates",
  announcements: "announcements",
  targetedAnnouncements: "event announcements",
  concerns: "reported concerns",
  organizers: "organizer verification",
  users: "member directory",
  clubEvents: "club shifts",
  clubMembers: "club rosters",
  clubHours: "club hours",
  clubCodes: "club join codes",
  invites: "guest links",
  settings: "organization settings",
  profile: "account profile",
};

const Sync = {
  // Each key includes the scope (for example, a club or event ID). History
  // and report times are ephemeral diagnostics and never contain documents.
  feeds: new Map(),
  history: [],
  lastReport: new Map(),
  type(key) {
    return key.split(":")[0];
  },
  watch(key, reference, receive, clear) {
    this.remove(key);
    const feed = { key, reference, receive, clear };
    this.feeds.set(key, feed);
    this.listen(feed);
  },
  listen(feed) {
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
    }, LOADING_DELAY);
    feed.timer = setTimeout(() => {
      if (feed.attempt !== attempt) return;
      feed.status = "slow";
      Cloud.later();
      feed.timer = setTimeout(() => {
        if (feed.attempt !== attempt) return;
        feed.status = "timeout";
        this.report("read", feed.key, { code: "deadline-exceeded" });
        Cloud.later();
      }, LOAD_RECOVERY_DELAY - SLOW_LOADING_DELAY);
    }, SLOW_LOADING_DELAY);
    const fail = error => {
      if (feed.attempt !== attempt) return;
      clearTimeout(feed.timer);
      feed.attempt = null;
      feed.status = "error";
      this.report("read", feed.key, error);
      if (DB.live && requiredFeeds(ui.view).includes(this.type(feed.key))) {
        closeModal(false);
        if (confirmation) closeConfirmation(false);
      }
      feed.clear(); // discard records when the server withdraws access
      Cloud.later();
    };
    const list = typeof feed.reference.limit === "function";
    const size = 100,
      pages = [];
    feed.more = false;
    feed.busy = false;
    // Limit each live query, including pages explicitly requested by the user.
    // If a cursor moves, drop the dependent pages instead of showing stale rows.
    const discard = index => {
      for (const page of pages.splice(index)) {
        clearTimeout(page.timer);
        page.stop?.();
      }
      feed.busy = false;
    };
    feed.stop = () => discard(0);
    const subscribe = after => {
      const index = pages.length,
        page = { docs: [] };
      pages.push(page);
      const active = () => feed.attempt === attempt && pages[index] === page;
      const failed = error => {
        if (!active()) return;
        discard(0);
        fail(error);
      };
      if (index) {
        feed.busy = true;
        page.timer = setTimeout(() => failed({ code: "deadline-exceeded" }), LOAD_RECOVERY_DELAY);
        Cloud.later();
      }
      try {
        const ref = after ? feed.reference.startAfter(after) : feed.reference;
        const query = list ? ref.limit(size) : ref;
        page.stop = query.onSnapshot(
          { includeMetadataChanges: true },
          snapshot => {
            if (!active() || snapshot.metadata.fromCache) return;
            clearTimeout(feed.timer);
            clearTimeout(page.timer);
            feed.status = "ready";
            try {
              if (!list) feed.receive(snapshot);
              else {
                const docs = snapshot.docs;
                if (page.docs.at(-1)?.id !== docs.at(-1)?.id || docs.length !== page.docs.length)
                  discard(index + 1);
                page.docs = docs;
                if (index === pages.length - 1) {
                  feed.busy = false;
                  feed.more = docs.length === size;
                }
                feed.receive({ docs: pages.flatMap(p => p.docs) });
              }
            } catch {
              failed({ code: "data-loss" });
              return;
            }
            Cloud.later();
          },
          failed
        );
      } catch (error) {
        failed(error);
      }
    };
    feed.next = () => subscribe(pages.at(-1).docs.at(-1));
    subscribe();
  },
  next(key) {
    const feed = this.feeds.get(key);
    if (feed?.status === "ready" && feed.more && !feed.busy) feed.next();
  },
  more(keys) {
    return DB.live && keys.some(key => this.feeds.get(key)?.more);
  },
  pageControls(onlyKey) {
    if (!DB.live) return "";
    const feeds = [...this.feeds.values()].filter(
      f =>
        f.status === "ready" &&
        f.more &&
        (onlyKey
          ? f.key === onlyKey
          : this.type(f.key) !== "rosters" || ["members", "hour-alerts"].includes(ui.view))
    );
    return feeds
      .map(
        f =>
          `<button class="btn secondary sm" data-act="moreRecords" data-id="${esc(f.key)}" ${f.busy ? "disabled" : ""}>${f.busy ? "Loading" : "Load more"} ${esc(feedLabels[this.type(f.key)] || "records")}</button>`
      )
      .join("");
  },
  remove(key) {
    const feed = this.feeds.get(key);
    if (!feed) return;
    feed.attempt = null;
    clearTimeout(feed.buffer);
    clearTimeout(feed.timer);
    feed.stop?.();
    this.feeds.delete(key);
  },
  workspaceReset() {
    for (const key of this.feeds.keys()) if (key !== "settings") this.remove(key);
  },
  outstanding(types) {
    return [...this.feeds.values()].filter(
      f => f.status !== "ready" && (!types || types.includes(this.type(f.key)) || types.includes(f.key))
    );
  },
  failed(feed) {
    return feed.status === "error" || feed.status === "timeout";
  },
  retry(types) {
    for (const feed of this.outstanding(types)) if (this.failed(feed)) this.listen(feed);
    Cloud.later();
  },
  report(operation, source, error) {
    const type = this.type(source);
    const collection = Object.hasOwn(feedLabels, type) ? type : "service";
    const raw = String(error?.code || "unknown").replace(/^firestore\//, "");
    const code = /^[a-z][a-z/-]{0,55}$/.test(raw) ? raw : "unknown";
    const key = [operation, collection, code].join("|"),
      now = Date.now();
    if (now - (this.lastReport.get(key) || 0) < 60000) return;
    this.lastReport.set(key, now);
    const detail = { operation, collection, code };
    this.history = [{ time: now, ...detail }, ...this.history].slice(0, 20);
    console.warn("Altruit request failed", detail);
    this.performance()
      .then(perf => {
        if (!perf) return;
        const trace = perf.trace("workspace_request_failure");
        trace.record(now, 1, { attributes: detail, metrics: { failures: 1 } });
      })
      .catch(() => {}); // Monitoring never changes the outcome of a user operation.
  },
  performance() {
    if (!window.FIREBASE_CONFIG?.appId || window.FIREBASE_EMULATOR || !window.firebase?.apps?.length)
      return Promise.resolve(null);
    if (!this.perf)
      this.perf = new Promise(resolve => {
        const script = document.createElement("script");
        script.src = FIREBASE_SDK + "firebase-performance-compat.js";
        script.integrity = "sha384-kxSf+N88fvVSHQe6JeR5vUnBWtc9/Bx+FMtgWCpqGG7i0Uw3f3nYhhEAJBStpL0E";
        script.crossOrigin = "anonymous";
        script.onload = () => {
          try {
            const perf = firebase.performance();
            perf.instrumentationEnabled = false;
            resolve(perf);
          } catch {
            resolve(null);
          }
        };
        script.onerror = () => {
          this.perf = null;
          resolve(null);
        };
        document.head.appendChild(script);
      });
    return this.perf;
  },
};

// These screens make decisions from counts, attendance, membership or capacity.
// Other subscriptions can fail or remain pending without hiding the screen.
function requiredFeeds(view) {
  const schedule = ["events", "regs", "memberships", "clubEvents", "bookings"];
  const service = [...schedule, "hourLogs", "clubs"];
  if (clubHoursRoute(view)) return service;
  switch (view) {
    case "dashboard":
      return [...service, "clubHours"];
    case "find":
    case "shifts":
      return schedule;
    case "club-opportunities":
      return ["memberships", "clubs", "clubEvents", "regs", "bookings"];
    case "events":
      return ["events", "clubs", "memberships", "clubEvents"];
    case "hours":
      return service;
    case "review-hours":
    case "hour-alerts":
    case "members":
      return ["clubs", "memberships"];
    case "clubs":
      return service;
    case "manage":
      return ["clubs", "memberships", "clubMembers", "concerns"];
    case "updates":
      return ["clubs", "memberships", "events", "clubEvents", "sent"];
    case "news":
      return ["announcements", "targetedAnnouncements", "notices"];
    default:
      return [];
  }
}
