"use strict";

const {getServices,adapt,parseBody} = require("../functions/runtime");

module.exports = async function handler(req,res){
  try {
    const request=adapt(req,res);
    const {action,url}=request;
    const internalRoute=process.env.VERCEL && url.search==="?action="+action;
    if (!action || (url.search && !internalRoute)) return res.status(400).json({error:"Use a valid VolunteerHub request."});
    if (!await parseBody(req,request,res)) return;
    const {api,check,local,site}=getServices();
    if (!request.ip || (!local && request.get("origin")!==new URL(site).origin)){
      return res.status(403).json({error:"Open VolunteerHub on its official website."});
    }
    if (await check(request,res)) await api.request(request,res);
  } catch {
    if (!res.headersSent) res.status(503).json({error:"Live setup is unavailable. You can use the demo from Sign up."});
  }
};
