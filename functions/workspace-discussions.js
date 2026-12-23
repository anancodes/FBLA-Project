"use strict";

const {validId,requireValue,text} = require("./workspace");

function discussionActions({db,doc,query,list,value,member,isManager,fullAccount}){
  async function clubAnnouncementList(_,actor){
    fullAccount(actor);
    const memberships = list(await query("memberships","userId",actor.id).get());
    const updates = await Promise.all(memberships.map(async membership => {
      const feed = await doc("clubs",membership.clubId).collection("announcements").orderBy("at","desc").limit(25).get();
      return feed.docs.map(item => item.data());
    }));
    return updates.flat().sort((a,b) => b.at.localeCompare(a.at)).slice(0,50);
  }

  async function postClubAnnouncement({clubId,body,requestId},actor){
    fullAccount(actor);
    requireValue(typeof requestId === "string" && /^[0-9a-f-]{36}$/.test(requestId),"Invalid send request.");
    const message = text(body,1,2000,"Enter a message from 1 to 2,000 characters.",true);
    requireValue(validId(clubId),"Choose a club.");
    const id = actor.id + "_" + requestId;
    const ref = doc("clubs",clubId).collection("announcements").doc(id);
    return db.runTransaction(async tx => {
      const club = await value(doc("clubs",clubId),tx);
      requireValue(club && !club.archived && await isManager(club,actor,tx) && await member(clubId,actor.id,tx),
        "Only club coordinators can post a club announcement.",403);
      const previous = await value(ref,tx);
      requireValue(!previous || previous.body === message,"This announcement already exists.",409);
      if (!previous) tx.create(ref,{id,clubId,clubName:club.name,from:actor.name,body:message,at:new Date().toISOString()});
      return {id};
    });
  }

  return {clubAnnouncementList,postClubAnnouncement};
}

module.exports = {discussionActions};
