"use strict";
const {adapt,getServices,parseBody}=require("../functions/runtime");
const connector=require("../functions");
module.exports=async(req,res)=>{
  try{
    const request=adapt(req,res), params=request.url.searchParams;
    const callback=request.method==="GET";
    if(!request.ip || (!callback && (!/^(status|connect|disconnect)$/.test(params.get("action")) || [...params].length!==1)) ||
      callback && [...params.keys()].some(k=>!["code","state","scope","authuser","prompt","hd","error","iss","error_description","error_uri"].includes(k) || params.getAll(k).length!==1 || params.get(k).length>4096)){
      return res.status(400).json({error:"Invalid mailbox request."});
    }
    request.query=Object.fromEntries(params);
    request.path=callback?"/callback":"/"+params.get("action");
    if(!await parseBody(req,request,res)) return;
    await connector(getServices()).gmail(request,res);
  }catch{
    if(!res.headersSent) res.status(503).json({error:"Mailbox unavailable."});
  }
};
