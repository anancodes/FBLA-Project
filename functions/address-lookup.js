"use strict";
const {createHmac,timingSafeEqual} = require("node:crypto");
const Address = require("../volunteerhub-web/vh-web/js/event-address");

const provider = "https://photon.komoot.io/api/";
const regions = new Map(Object.entries(Address.states).map(([code,name])=>[name.toLowerCase(),code]));
const cache = new Map();

function parseSuggestions(data,query=""){
  const number=query.split(/\s+/)[0].toLowerCase();
  const unique = new Map();
  for(const feature of (data?.features || []).slice(0,12)){
    const p = feature.properties;
    if(p?.countrycode?.toUpperCase() !== "US" || !p.housenumber || !p.street || feature.geometry?.type !== "Point") continue;
    if(number && String(p.housenumber).toLowerCase()!==number) continue;
    const [lon,lat] = feature.geometry.coordinates;
    if(!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180) continue;
    const address = {street:`${p.housenumber} ${p.street}`.trim(),city:(p.city || p.town || p.village || p.locality || "").trim(),
      state:regions.get(p.state?.toLowerCase()) || p.state,zip:p.postcode?.match(/^\d{5}/)?.[0]};
    if(Address.valid(address)) unique.set(Address.display(address),{address,point:{lat,lon}});
  }
  // Keep exact streets ahead of fuzzy matches before limiting what the user sees.
  const rows=[...unique.values()];
  const score=row=>Address.exact(query,[row]) ? 1 : 0;
  return rows.sort((a,b)=>score(b)-score(a)).slice(0,5);
}

const sign = (secret,payload) => createHmac("sha256",secret).update("event-address:"+payload).digest();
function receipt(secret,uid,row,now=Date.now()){
  const payload = Buffer.from(JSON.stringify({uid,expires:now+86400000,...row})).toString("base64url");
  return payload+"."+sign(secret,payload).toString("base64url");
}
function verifiedPoint(secret,uid,address,proof,now=Date.now()){
  try{
    const [payload,encoded] = proof.split(".");
    const mac = Buffer.from(encoded,"base64url");
    if(mac.length!==32 || !timingSafeEqual(mac,sign(secret,payload))) return null;
    const row = JSON.parse(Buffer.from(payload,"base64url"));
    return row.uid===uid && row.expires>now && Address.same(row.address,address) ? row.point : null;
  }catch{return null;}
}

async function addressSuggestions({db,secret,actor,query,day,check,fetcher=fetch}){
  const key=query.toLowerCase();
  const now=Date.now();
  let rows = cache.get(key);
  if(!rows || rows.until<=now){
    const counter=db.doc(actor ? "dailyUsage/addressSuggestions" : "dailyUsage/demoAddresses");
    const limit=actor ? 60 : 30;
    await db.runTransaction(async tx=>{
      const snapshot=await tx.get(counter), date=day();
      const used=snapshot.get("day")===date ? snapshot.get("count") || 0 : 0;
      check(used<limit,"Address lookup has reached today’s beta limit. Enter the address manually.",429);
      tx.set(counter,{day:date,count:used+1});
    });
    const url=new URL(provider);
    url.search=new URLSearchParams({q:query,countrycode:"US",layer:"house",limit:"12",lang:"en"});
    try{
      const response=await fetcher(url,{signal:AbortSignal.timeout(3000),redirect:"error"});
      if(!response.ok) throw Error("Address provider unavailable");
      rows={items:parseSuggestions(await response.json(),query),until:now+3600000};
    }catch{
      check(false,"Address suggestions are unavailable. Enter the street, city, state, and ZIP below.",503);
    }
    if(cache.size>=128) cache.delete(cache.keys().next().value);
    cache.set(key,rows);
  }
  if(!actor) return rows.items.map(({address,point})=>({address,point}));
  return rows.items.map(row=>({address:row.address,proof:receipt(secret,actor.id,row,now)}));
}

module.exports={addressSuggestions,parseSuggestions,receipt,verifiedPoint};
