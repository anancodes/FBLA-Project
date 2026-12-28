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
