"use strict";

const {validId,requireValue,text} = require("./workspace");

function discussionActions({db,doc,query,list,value,member,isManager,fullAccount,orgManager,managesEvent,roster,profile}){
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
      requireValue(club && club.visibility !== "public" && !club.archived && await isManager(club,actor,tx) && await member(clubId,actor.id,tx),
        "Only club coordinators can post a club announcement.",403);
      const previous = await value(ref,tx);
      requireValue(!previous || previous.body === message,"This announcement already exists.",409);
      if (!previous) tx.create(ref,{id,clubId,clubName:club.name,from:actor.name,body:message,at:new Date().toISOString()});
      return {id};
    });
  }

  async function postAnnouncement({id,title,body,audience},actor){
    fullAccount(actor);
    requireValue(validId(id) && typeof audience === "string" &&
      (audience === "all" || /^[1-9][0-9]{0,15}$/.test(audience) && validId(Number(audience))),"Choose a valid audience.");
    const headline = text(title,3,100,"Enter a headline from 3 to 100 characters.");
    const message = text(body,10,3000,"Enter an update from 10 to 3,000 characters.",true);
    const ref = doc("announcements",id);
    return db.runTransaction(async tx=>{
      const author = await profile(actor.id,tx);
      requireValue(orgManager(author),"Only approved organizers can post an organization update.",403);
      const previous = await value(ref,tx);
      if (previous){
        requireValue(previous.authorId === actor.id && previous.audience === audience &&
          previous.title === headline && previous.body === message,"This update already exists.",409);
        return {id};
      }
      let recipientIds = [];
      if (audience !== "all"){
        const event = await value(doc("events",audience),tx);
        requireValue(event && await managesEvent(event,author,tx),"Choose an event you manage.",403);
        const records = await roster(tx,event.id);
        recipientIds = [...new Set(records.filter(r=>!r.guestEmail).map(r=>r.userId))];
        requireValue(recipientIds.length <= 500,"This group exceeds the recipient limit.",409);
      }
      tx.create(ref,{id,audience,title:headline,body:message,recipientIds,authorId:actor.id,at:new Date().toISOString()});
      return {id};
    });
  }
  return {clubAnnouncementList,postClubAnnouncement,postAnnouncement};
}

module.exports = {discussionActions};
