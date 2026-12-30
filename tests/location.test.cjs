const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ctx = vm.createContext({orgPlace:() => 'Washington, DC'});
for (const name of ['utils.js','zipdata.js','geo.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../volunteerhub-web/vh-web/js',name),'utf8'),ctx);
const run = expression => vm.runInContext(expression,ctx);

test('ZIP lookup keeps leading zeros and validates known ZIP codes', () => {
  assert.equal(run("userLocation({zip:'02108'}).zip"),'02108');
  assert.equal(run("zipError('02108')"),'');
  assert.match(run("zipError('Boston')"),/5-digit/);
  assert.match(run("zipError('00000')"),/find ZIP/);
});
test('ZIP takes precedence over legacy city data without guessing missing ZIPs', () => {
  assert.equal(run("userLocation({location:{city:'Boston',st:'MA'}})"),null);
  assert.equal(run("userLocation({zip:'20018',location:{city:'Boston',st:'MA'}}).zip"),'20018');
  assert.equal(run('userLocation({})'),null);
});
test('distance uses ZIP centers', () => {
  assert.equal(run("distanceMiles(lookupZip('20018'),lookupZip('20018'))"),0);
  assert.ok(run("distanceMiles(lookupZip('02108'),lookupZip('20018'))") > 0);
});

test('Chicago service dates and calendar instants match across devices and daylight saving',()=>{
  assert.equal(run('serviceTime(Date.parse("2027-01-01T02:30:00Z"))'),"2026-12-31T20:30");
  assert.equal(run('shiftInstant("2026-07-02","09:00")'),Date.parse("2026-07-02T14:00:00Z"));
  assert.equal(run('shiftInstant("2026-12-02","09:00")'),Date.parse("2026-12-02T15:00:00Z"));
});

test("US address suggestions require a complete address and bind the point to its organizer and address", () => {
  const {parseSuggestions,receipt,verifiedPoint}=require("../functions/address-lookup");
  const properties={countrycode:"US",housenumber:"1200",street:"Main Street",city:"Boston",state:"Massachusetts",postcode:"02108"};
  const geometry={type:"Point",coordinates:[-71.06,42.36]};
  const rows=parseSuggestions({features:[{properties,geometry},{properties:{...properties,countrycode:"CA"},geometry},
    {properties:{...properties,housenumber:""},geometry},{properties,geometry}]});
  assert.equal(rows.length,1);
  const {address,point}=rows[0];
  assert.deepEqual(address,{street:"1200 Main Street",city:"Boston",state:"MA",zip:"02108"});
  const secret="synthetic-test-key", proof=receipt(secret,"owner",rows[0],100);
  assert.deepEqual(verifiedPoint(secret,"owner",address,proof,101),point);
  assert.equal(verifiedPoint(secret,"owner",{...address,zip:"02109"},proof,101),null);
  assert.equal(verifiedPoint(secret,"other",address,proof,101),null);
  assert.equal(verifiedPoint(secret,"owner",address,proof,86400100),null);
});
