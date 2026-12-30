const test=require('node:test');
const assert=require('node:assert/strict');
const helper=require('./browser-helpers.cjs');
const {installGuestFirebase}=require('./firebase-standin.cjs');
test.before(helper.start);test.after(helper.stop);

// The hosted site: Firebase configured, nobody signed in.
async function hostedPage(t, hash = ''){
  const p = await helper.page(t);
  await p.addInitScript(installGuestFirebase);
  await p.route('**/js/firebase-config.js', r => r.fulfill({contentType:'text/javascript',
    body:'window.FIREBASE_CONFIG={apiKey:"fixture"}; window.FIREBASE_SDK_BASE="/firebase-fixture/";'}));
  await p.route('**/firebase-fixture/**', r => r.fulfill({contentType:'text/javascript', body:''}));
  await p.goto(new URL(p.url()).origin + '/index.html' + hash);
  await p.waitForFunction(() => guestMock.ready());
  await p.evaluate(() => guestMock.auth.notify(null));
  return p;
}

test('one signup demo supports both workflows, isolates data, and returns to signup', async t => {
  const p = await hostedPage(t);
  await p.locator('.landing-actions a[href="#signup"]').click();
  await p.getByRole('link',{name:'Open demo',exact:true}).click();
  await p.waitForSelector('.pv-sidebar');
  assert.equal(await p.evaluate(() => ui.demo && !DB.live), true);
  assert.match(await p.locator('.pv-brand').textContent(), /Demo with sample data/);
  assert.match(await p.locator('.pv-footer').textContent(), /Fictional sample records/);
  assert.equal(await p.locator('h1').textContent(),'Welcome back, Maya');
  const identity = await p.evaluate(() => currentUser().id);
  await p.goBack();
  await p.getByRole('link',{name:'Open demo',exact:true}).waitFor();
  await p.goForward();
  await p.getByRole('heading',{name:'Welcome back, Maya',exact:true}).waitFor();
  assert.equal(await p.evaluate(() => currentUser().id),identity);
  await p.locator('.rail a[data-v="find"]').click();
  const signUp = p.locator('#open-shifts [data-act="signup"]').first();
  const minAge = await signUp.evaluate(button=>eventById(asId(button.dataset.id)).minAge);
  assert.ok(minAge,'The sample shift sets a minimum age');
  await signUp.click();
  const dialog = p.getByRole('dialog',{name:'Sign up for this shift?'});
  assert.match(await dialog.textContent(),new RegExp(`Ages ${minAge} and older`));
  await dialog.getByRole('textbox',{name:/Comments/}).fill('Sample sign-up');
  await dialog.getByRole('button',{name:'Confirm sign-up'}).click();
  assert.equal(await p.evaluate(() => state.regs.some(r => r.userId === currentUser().id && r.comments === 'Sample sign-up')),true);
  await p.locator('.rail a[data-v="manage"]').click();
  await p.locator('[data-act="manageClub"]').first().click();
  assert.ok(await p.locator('[data-act="clubCsvDownload"]').isVisible());
  assert.equal(await p.evaluate(() => currentUser().id),identity);
  assert.deepEqual(await p.evaluate(() => guestMock.writes), []);
  await p.evaluate(() => guestMock.auth.notify(null));
  assert.equal(await p.evaluate(() => currentUser().id),identity);
  await p.locator('.pv-utility-links [data-act="logout"]').click();
  await p.waitForFunction(() => !currentUser() && !ui.demo);
  assert.equal(new URL(p.url()).hash,'#signup');
  assert.equal(await p.getByRole('link',{name:'Open demo',exact:true}).count(),1);
});

test('legacy demo links use the same sample account', async t => {
  const p = await hostedPage(t, '#demo-volunteer');
  const coordinator = await hostedPage(t, '#demo-coordinator');
  for (const page of [p,coordinator]) {
    assert.equal(await page.locator('h1').textContent(),'Welcome back, Maya');
    assert.equal(await page.evaluate(() => currentUser().id),2);
  }
});

test('demo changes stay in this browser until the sample data is reset', async t => {
  const p = await hostedPage(t, '#demo-volunteer');
  await p.waitForSelector('.pv-sidebar');
  const before = await p.evaluate(() => state.regs.length);
  await p.evaluate(() => { const e = state.events.find(x => x.date > TODAY && !x.clubId && spotsLeft(x) > 0); DB.add('regs', {id:DB.newId('regs'), userId:currentUser().id, eventId:e.id, status:'registered', hours:0}); save(); });
  await p.reload(); await p.waitForFunction(() => guestMock.ready()); await p.evaluate(() => guestMock.auth.notify(null));
  await p.waitForSelector('.pv-sidebar');   // a refresh stays in the demo
  assert.equal(await p.evaluate(() => state.regs.length), before + 1);
  await p.locator('[data-act="arm"][data-v="resetdemo:sample"]').click(); await p.locator('[data-act="confirm"]').click();
  assert.equal(await p.evaluate(() => state.regs.length), before);
  assert.deepEqual(await p.evaluate(() => guestMock.writes), []);
});

test("hosted demo resolves one event address, ignores stale searches and keeps ambiguous streets selectable",async t=>{
  const p=await hostedPage(t,"#demo");
  await p.locator(".pv-sidebar").waitFor();
  await p.evaluate(()=>{
    window.FIREBASE_APP_CHECK_SITE_KEY="fixture";
    window.searchRequests=[];
    Cloud.workspace=(action,data,options)=>new Promise(resolve=>searchRequests.push({action,data,options,resolve}));
    handlers.nav("events");
  });
  await p.locator('[data-act=newEvent]').click();
  await p.fill("#ef-title","School supplies drive");
  await p.fill("#ef-desc","Collect supplies at the school entrance.");
  await p.getByRole("button",{name:"Continue to location"}).click();
  await p.fill("#ef-loc","1000 Oak Street");
  await p.waitForFunction(()=>searchRequests.length===1);
  await p.fill("#ef-loc","20700 Kingsland Blvd");
  await p.waitForFunction(()=>searchRequests.length===2);
  const result={address:{street:"20700 Kingsland Boulevard",city:"Katy",state:"TX",zip:"77450"},point:{lat:29.7,lon:-95.7}};
  await p.evaluate(result=>{
    searchRequests[1].resolve({items:[result]});
    searchRequests[0].resolve({items:[]});
  },result);
  assert.deepEqual(await p.evaluate(()=>searchRequests.map(r=>[r.action,r.options.publicAccess])),[["demoAddress",true],["demoAddress",true]]);
  assert.equal(await p.inputValue("#ef-city"),"Katy");
  assert.equal(await p.inputValue("#ef-state"),"TX");
  assert.equal(await p.inputValue("#ef-zip"),"77450");
  await p.fill("#ef-loc","20900 Kingsland Blvd");
  assert.equal(await p.inputValue("#ef-zip"),"");
  await p.waitForFunction(()=>searchRequests.length===3);
  await p.evaluate(result=>{
    const address={...result.address,street:"20900 Kingsland Boulevard"};
    searchRequests[2].resolve({items:[{address},{address:{...address,city:"Houston",zip:"77003"}}]});
  },result);
  await p.locator(".address-suggestion").first().waitFor();
  assert.equal(await p.inputValue("#ef-city"),"");
  await p.locator("#ef-loc").press("ArrowDown");
  await p.keyboard.press("ArrowDown");
  const second=p.locator(".address-suggestion").nth(1);
  assert.equal(await second.evaluate(el=>el===document.activeElement),true);
  const choice=await second.locator("span").textContent();
  await p.keyboard.press("Enter");
  assert.equal(await p.inputValue("#ef-city"),choice.split(",")[0]);
  await p.fill("#ef-loc","20700 Kingsland Blvd");
  await p.getByRole("button",{name:"Review event"}).click();
  await p.getByText("20700 Kingsland Boulevard, Katy, TX 77450",{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>searchRequests.length),3);
  await p.getByRole("button",{name:"Publish event"}).click();
  const e=await p.evaluate(()=>state.events.find(e=>e.title==="School supplies drive"));
  assert.deepEqual(e.addressPoint,result.point);
  assert.deepEqual(e.address,result.address);
  assert.equal(e.addressProof,undefined);
});

test("address fallback accepts a pasted US address and manual mode stops automatic lookup",async t=>{
  const p=await hostedPage(t,"#demo");
  await p.locator(".pv-sidebar").waitFor();
  await p.setViewportSize({width:320,height:640});
  await p.evaluate(()=>{
    window.FIREBASE_APP_CHECK_SITE_KEY="fixture";
    window.lookupCount=0;
    Cloud.workspace=async()=>{lookupCount++;throw new Error("No connection");};
    handlers.nav("events");
  });
  await p.locator('[data-act=newEvent]').click();
  await p.fill("#ef-title","Reading club");
  await p.fill("#ef-desc","Read aloud with elementary school students.");
  await p.getByRole("button",{name:"Continue to location"}).click();
  await p.fill("#ef-loc","110 Main St, Boston, MA 02108");
  await p.getByRole("button",{name:"Review event"}).click();
  await p.getByText("110 Main St, Boston, MA 02108",{exact:true}).waitFor();
  await p.getByRole("button",{name:"Back",exact:true}).click();
  await p.fill("#ef-loc","");
  await p.locator("#ef-manual").click();
  await p.fill("#ef-loc","110 Main St");
  await p.fill("#ef-zip","02108");
  assert.equal(await p.inputValue("#ef-state"),"MA");
  await p.getByRole("button",{name:"Review event"}).click();
  await p.getByText("110 Main St, Boston, MA 02108",{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>lookupCount),1);
});
