// Live mode against a small Firebase stand-in: anonymous sign-in, invite lookup and the profile write.
function installGuestFirebase() {
  const listeners = new Map(),
    docs = new Map([
      ["invites/LIVEINVITE23", { code: "LIVEINVITE23", active: true }],
      ["invites/OFFINVITE234", { code: "OFFINVITE234", active: false }],
    ]);
  const snap = (path, record) => ({
    exists: !!record,
    metadata: { fromCache: false, hasPendingWrites: false },
    data: () => structuredClone(record),
    ref: ref(path),
  });
  function ref(path, filter = null) {
    return {
      path,
      doc: id => ref(`${path}/${id}`),
      where: (f, op, v) => ref(path, [f, op, v]),
      async get() {
        mock.reads.push(path);
        return snap(path, docs.get(path));
      },
      async set(record) {
        mock.writes.push({ path, record });
        docs.set(path, record);
        listeners.get(path)?.next(snap(path, record));
      },
      async update(fields) {
        docs.set(path, { ...docs.get(path), ...fields });
      },
      onSnapshot(options, next) {
        if (typeof options === "function") next = options;
        const key = filter ? path + "|" + JSON.stringify(filter) : path;
        listeners.set(key, { next, filter });
        if (path.split("/").length % 2 === 0 && docs.has(path))
          setTimeout(() => next(snap(path, docs.get(path))), 0);
        return () => listeners.delete(key);
      },
    };
  }
  const auth = {
    currentUser: null,
    persistence: [],
    async setPersistence(p) {
      this.persistence.push(p);
    },
    onAuthStateChanged(next) {
      this.notify = next;
    },
    async signInAnonymously() {
      mock.anonymousSignIns++;
      this.currentUser = {
        uid: "anon1",
        isAnonymous: true,
        emailVerified: false,
        email: null,
        async delete() {},
      };
      this.notify(this.currentUser);
      return { user: this.currentUser };
    },
    async signOut() {
      this.currentUser = null;
      this.notify(null);
    },
  };
  const mock = {
    anonymousSignIns: 0,
    reads: [],
    writes: [],
    auth,
    ready: () => !!auth.notify,
    pushAll() {
      for (const [key, l] of listeners)
        if (key.split("|")[0].split("/").length % 2 === 1)
          l.next({ metadata: { fromCache: false, hasPendingWrites: false }, docs: [] });
    },
  };
  window.guestMock = mock;
  window.firebase = {
    initializeApp() {},
    auth: () => auth,
    firestore: () => ({
      clearPersistence: async () => {},
      doc: ref,
      collection: ref,
      batch: () => ({ set() {}, update() {}, commit: async () => {} }),
    }),
  };
  window.firebase.auth.Auth = { Persistence: { SESSION: "session", LOCAL: "local" } };
  window.firebase.auth.EmailAuthProvider = { credential: () => ({}) };
  window.firebase.firestore.FieldValue = { serverTimestamp: () => "fixture-timestamp" };
}
module.exports = { installGuestFirebase };
