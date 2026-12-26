/* Local demo changes stay in the browser. Live writes wait for the API,
 * then merge confirmed updates with the read-only Firestore subscriptions. */
"use strict";

// Older profiles retain their organization approval through their original marker.
const isOrganizationOrganizer = u => !!u && (u.organizer === true || u.role === "coordinator");
const DB = {
  live: false,      // true while signed in to the real database

  // Unique ids: small counting numbers in demo mode; time-based numbers in live
  // mode so two people creating things at the same moment never collide.
  newId(coll){
    return this.live ? Date.now() * 100 + Math.floor(Math.random() * 100) : nid(state[coll]);
  },
  registrationId(eventId, userId){ return this.live ? `${eventId}_${userId}` : this.newId("regs"); },
  add(coll, obj){
    if (this.live) throw new Error("Use a confirmed server action.");
    state[coll].push(obj);
    return obj;
  },
  update(coll, obj, fields){
    if (this.live) throw new Error("Use a confirmed server action.");
    Object.assign(obj, fields);
    return obj;
  },
  remove(coll, id){
    if (this.live) throw new Error("Use a confirmed server action.");
    state[coll] = state[coll].filter(x => x.id !== id);
  },
  setOrg(org){
    state.org = org;
    if (this.live) return Cloud.setOrg(org);
  },

  // Wait for the server on actions that require a confirmed outcome. Firestore batches
  // recurring events and bulk attendance as a single atomic commit.
  async commit(coll, changes){
    const target = state;
    const previous = new Map(state[coll].map(item => [item.id, item]));
    await Cloud.commit(coll, changes);
    if (target !== state) return;
    for (const {id, record, fields} of changes){
      const existing = state[coll].find(item => item.id === id);
      // A listener may have already delivered a newer version while the write was pending.
      if (existing && existing === previous.get(id)) Object.assign(existing, record || fields);
      else if (!existing && !previous.has(id) && record) state[coll].push(record);
    }
  },

  /* Permission checks that mirror the database's security rules (firestore.rules),
     so the app doesn't try something the database will refuse. */
  isVerifiedCoordinator(u = currentUser()){ return !!u && !u.guest && (u.admin || (isOrganizationOrganizer(u) && u.verified)); },
  canManageReg(r){
    const u = currentUser();
    if (!this.live) return true;
    const e = eventById(r.eventId);
    return r.userId === u.id || this.isVerifiedCoordinator(u) || (!!e && !!e.clubId && isClubManager(e.clubId, u));
  },
  canNotify(userId, clubId){
    const u = currentUser();
    return !this.live || userId === u.id || this.isVerifiedCoordinator(u) || (!!clubId && isClubManager(clubId, u) && !!membershipOf(clubId, userId));
  },
};
