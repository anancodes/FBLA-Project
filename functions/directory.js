"use strict";

// Only publish validated fields from complete profiles. Legacy and manually
// provisioned admin records can contain role flags without any contact fields.
function projection(user,uid=user?.id){
  if (!user || typeof uid !== "string" || user.id !== uid || !/^[\w-]{1,128}$/.test(uid) ||
      typeof user.name !== "string" || !user.name.trim() || user.name.length > 80) return null;
  const email = typeof user.email === "string" && user.email.length <= 254 ? user.email : "";
  const org = typeof user.org === "string" && user.org.length <= 100 ? user.org : "";
  return {id:uid,name:user.name,email,verified:user.verified === true,
    org,organizer:user.organizer === true || user.role === "coordinator"};
}
async function refreshDirectory(db,uid){
  const entry = db.doc("directory/"+uid);
  await db.runTransaction(async tx => {
    // Use current state even on a late or repeated delivery.
    const data = projection((await tx.get(db.doc("users/"+uid))).data(),uid);
    if (data) tx.set(entry,data);
    else tx.delete(entry);
  });
}
module.exports = {projection,refreshDirectory};
