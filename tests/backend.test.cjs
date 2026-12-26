"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {guard,windowLimit} = require("../functions/guard");
const {projection} = require("../functions/directory");

test("rate windows bound both traffic and memory and recover in the next minute",()=>{
  let now = 0;
  const check = windowLimit(2,()=>now);
  assert.equal(check("first",1),true);
  assert.equal(check("first",1),false);
  assert.equal(check("second",1),true);
  assert.equal(check("third",1),false);
  now += 60000;
  assert.equal(check("third",1),true);
});

test("production HTTP guard checks origins, size and attestation, including guest requests",async()=>{
  const origin = "https://volunteer.example.org", checked = [];
  const check = guard({origin:()=>origin,local:false,verify:async token=>{
    checked.push(token);
    if (token !== "valid") throw Error("internal verification detail");
  }});
  async function status({token,source=origin,method="POST",length=20,json=true,body={}}={}){
    const headers={origin:source,"X-Firebase-AppCheck":token};
    const req={get:k=>headers[k],method,path:"/register",rawBody:{length},body,ip:"127.0.0.1",is:()=>json};
    const res={set(){},status(code){this.code=code;return this;},json(data){assert.doesNotMatch(data.error,/internal/);},end(){}};
    return await check(req,res) ? 200 : res.code;
  }
  assert.equal(await status({source:"https://another.example.org"}),403);
  assert.equal(await status({method:"OPTIONS"}),204);
  assert.equal(await status({method:"GET"}),405);
  assert.equal(await status({length:16385}),413);
  assert.equal(await status({json:false}),415);
  assert.equal(await status({body:[]}),400);
  assert.equal(await status(),403);
  assert.equal(await status({token:"expired"}),403);
  assert.equal(await status({token:"valid"}),200);
  assert.deepEqual(checked,["expired","valid"]);
  for(let i=0;i<27;i++) assert.equal(await status({token:"valid"}),200);
  assert.equal(await status({token:"valid"}),429);
});

test("the coordinator projection omits a volunteer's private fields",()=>{
  const p=projection({id:"sample",name:"Alex",email:"alex@example.org",role:"volunteer",phone:"555",emergency:"Private",admin:true,zip:"01234"});
  assert.deepEqual(p,{id:"sample",name:"Alex",verified:false,org:"",organizer:false});
});

test("directory backfill skips incomplete and mismatched profiles without copying nested data",()=>{
  assert.equal(projection({admin:true},"admin"),null);
  assert.equal(projection({id:"a",name:"Avery"},"b"),null);
  assert.equal(projection({id:"a",name:"Avery",email:{private:"value"}},"a").email,undefined);
});

test("production attestation is bound to this Firebase web app",async()=>{
  const check=guard({origin:()=>"https://example.org",appId:"volunteerhub",local:false,
    verify:async token=>({appId:token})});
  const verify=async token=>{
    const headers={origin:"https://example.org","X-Firebase-AppCheck":token};
    const req={get:k=>headers[k],method:"POST",path:"/ready",rawBody:Buffer.from("{}"),body:{},ip:"127.0.0.1",is:()=>true};
    const res={set(){},status(code){this.code=code;return this;},json(){}};
    return await check(req,res) ? 200 : res.code;
  };
  assert.equal(await verify("different-app"),403);
  assert.equal(await verify("volunteerhub"),200);
});
