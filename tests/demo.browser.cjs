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

for (const role of ['volunteer','coordinator']){
  test(`the ${role} demo opens the full workspace with sample data and never writes to Firebase`, async t => {
    const p = await hostedPage(t);
    await p.locator(`.role-path.${role} .role-demo`).click();
    await p.waitForSelector('.pv-sidebar');
    assert.equal(await p.evaluate(() => currentUser().role), role);
    assert.equal(await p.evaluate(() => ui.demo && !DB.live), true);
    assert.match(await p.locator('.pv-brand').textContent(), /Demo with sample data/);
    const tourEnd = p.locator('[data-act="tourEnd"]'); if (await tourEnd.count()) await tourEnd.click();
    if (role === 'volunteer'){
      await p.locator('.rail a[data-v="find"]').click();
      assert.ok(await p.locator('#open-shifts > li').count() > 0);
    } else {
      await p.locator('.rail a[data-v="volunteers"]').click();
      assert.ok(await p.locator('tbody tr').count() > 5);
      await p.locator('.rail a[data-v="reports"]').click();
      assert.match(await p.locator('.report-recap').textContent(), /hours/);
    }
    assert.deepEqual(await p.evaluate(() => guestMock.writes), []);
    // A late sign-in notice from Firebase leaves the demo alone.
    await p.evaluate(() => guestMock.auth.notify(null));
    assert.equal(await p.evaluate(() => !!currentUser()), true);
    await p.locator('.pv-utility-links [data-act="logout"]').click();
    await p.waitForFunction(() => !currentUser() && !ui.demo);
    assert.equal(await p.locator('.role-path').count(), 2);
    await p.reload(); await p.waitForFunction(() => guestMock.ready()); await p.evaluate(() => guestMock.auth.notify(null));
    assert.equal(await p.evaluate(() => ui.demo), false);   // leaving the demo is remembered too
  });
}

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
