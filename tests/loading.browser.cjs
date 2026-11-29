const test = require('node:test');
const assert = require('node:assert/strict');
const helper = require('./browser-helpers.cjs');

test.before(helper.start);
test.after(helper.stop);

// Drive the Firebase compat boundary. Queries emit cache and server snapshots
// independently, and writes can be observed locally before they are acknowledged.
function installFirebaseMock(){
  const listeners = new Map(), reads = new Map(), counts = new Map(), deferred = new Set();
  function ref(path, filter = null){
    return {
      path,
      doc:id => ref(`${path}/${id}`),
      where:(field, op, value) => ref(path, [field, op, value]),
      set:async () => {},
      onSnapshot(options, next, error){
        if (typeof options === "function"){ error = next; next = options; }
        const key = filter ? path + "|" + JSON.stringify(filter) : path;
        const listener = {next, error, filter};
        listeners.set(key, listener);
        counts.set(path, (counts.get(path) || 0) + 1);
        return () => { if (listeners.get(key) === listener) listeners.delete(key); };
      },
    };
  }
  const auth = {
    currentUser:null,
    async setPersistence(){},
    onAuthStateChanged(next){ this.notify = next; },
    signInWithEmailAndPassword(){
      mock.signIns++;
      return new Promise((resolve, reject) => { mock.resolveSignIn = resolve; mock.rejectSignIn = reject; });
    },
    async signOut(){ this.currentUser = null; this.notify(null); },
  };
  const mock = {
    signIns:0, batches:[], singleReads:0,
    ready:() => !!auth.notify,
    signedOut:() => auth.notify(null),
    user(id, emailVerified = true){
      auth.currentUser = {uid:String(id), emailVerified, email:"person@example.org",
        async reload(){ this.emailVerified = mock.emailVerified; }, async getIdToken(){}, async sendEmailVerification(){}};
      auth.notify(auth.currentUser);
    },
    listens:path => counts.get(path) || 0,
    defer:path => deferred.add(path),
    fail(path, code){
      for (const [key, listener] of listeners){
        if (key !== path && !key.startsWith(path + "|")) continue;
        listeners.delete(key); // A Firestore listener terminates after a permission error.
        listener.error({code});
      }
      deferred.delete(path);
    },
    doc(path, record, fromCache = false){
      const snapshot = {exists:!!record, metadata:{fromCache}, data:() => structuredClone(record)};
      if (reads.has(path)){ reads.get(path)(snapshot); reads.delete(path); }
      else listeners.get(path).next(snapshot);
    },
    push(path, records, {fromCache = false, pending = []} = {}){
      if (deferred.has(path)) return;
      for (const [key, listener] of listeners){
        if (key !== path && !key.startsWith(path + "|")) continue;
        const scoped = records.filter(record => {
          if (!listener.filter) return true;
          const [field, op, value] = listener.filter;
          return op === "array-contains" ? record[field]?.includes(value) : record[field] === value;
        });
        listener.next({
          metadata:{fromCache, hasPendingWrites:pending.length > 0},
          docs:scoped.map(record => ({id:String(record.id), metadata:{hasPendingWrites:pending.includes(record.id)}, data:() => structuredClone(record)})),
        });
      }
    },
  };
  window.firebaseMock = mock;
  window.firebase = {
    initializeApp(){},
    auth:() => auth,
    firestore:() => ({
      clearPersistence:async () => {},
      doc:ref, collection:ref,
      runTransaction(callback){
        mock.singleReads++;
        return callback({get:({path}) => new Promise(resolve => reads.set(path, resolve))});
      },
      batch(){
        const changes = [];
        return {
          set:({path}, record) => changes.push({path, record}),
          update:({path}, fields) => changes.push({path, fields}),
          commit:() => new Promise((resolve, reject) => mock.batches.push({changes, resolve, reject})),
        };
      },
    }),
  };
  window.firebase.auth.Auth = {Persistence:{SESSION:"session"}};
  window.firebase.firestore.FieldValue = {serverTimestamp:() => "fixture-timestamp"};
}

async function livePage(t, options){
  const page = await helper.page(t, options);
  await page.clock.install();
  await page.addInitScript(installFirebaseMock);
  await page.route('**/js/firebase-config.js', r => r.fulfill({
    contentType:'text/javascript', body:'window.FIREBASE_CONFIG={apiKey:"fixture"}; window.FIREBASE_SDK_BASE="/firebase-fixture/";',
  }));
  await page.route('**/firebase-fixture/**', r => r.fulfill({contentType:'text/javascript', body:''}));
  await page.reload();
  await page.waitForFunction(() => firebaseMock.ready());
  return page;
}

function initialRecords(role){
  const sample = seed();
  const me = {...sample.users.find(u => u.role === role), id:`live-${role}`, toured:true};
  const source = sample.events.find(e => e.date > TODAY);
  const organizer = role === "coordinator" ? me : sample.users.find(u => u.role === "coordinator" && u.verified);
  const events = [
    {...source, id:901, slots:5, postedBy:organizer.id, clubId:null, skills:me.skills},
    {...source, id:902, date:TODAY, slots:5, postedBy:organizer.id, clubId:null, skills:me.skills},
  ];
  const roster = [3,4].map((userId, k) => ({id:801 + k, userId, eventId:902, status:"registered", hours:0}));
  firebaseMock.doc("settings/org",null);
  firebaseMock.user(me.id);
  firebaseMock.doc(`users/${me.id}`, me);
  for (const name of ["events","regs","announcements","notices","concerns","clubs","memberships","hourLogs","users","organizers","invites"]){
    const records = {events, regs:role === "coordinator" ? roster : [], users:sample.users,
      organizers:sample.users.filter(user => user.role === "coordinator")};
    firebaseMock.push(name, records[name] || []);
  }
}

test('account startup and workspace hold empty cache results and recover without extra requests', async t => {
  const page = await livePage(t, {reducedMotion:'reduce', viewport:{width:390,height:840}});
  assert.match(await page.locator('h1').textContent(), /Show up for your community/);
  assert.equal(await page.locator('.load-status').count(), 0, 'The public landing page stays available');
  await page.locator('.landing-actions a[href="#login"]').click();
  assert.equal(await page.locator('#loginForm [type="submit"]').isDisabled(), true);
  await page.clock.fastForward(250);
  assert.match(await page.locator('#connection-status').textContent(), /Connecting to VolunteerHub sign-in/);
  await page.evaluate(() => {
    const me = {...seed().users.find(u => u.role === "volunteer"), id:"live-volunteer", toured:true};
    window.fixtureUser = me;
    firebaseMock.user(me.id);
    firebaseMock.doc(`users/${me.id}`, me, true);
  });
  await page.clock.fastForward(250);
  assert.match(await page.locator('#connection-status').textContent(), /Opening your VolunteerHub profile/);
  await page.evaluate(() => {
    const me = window.fixtureUser;
    firebaseMock.doc(`users/${me.id}`, me);
    firebaseMock.push("events",[],{fromCache:true});
  });
  await page.clock.fastForward(350);
  const sidebar = page.locator('.pv-sidebar');
  assert.equal(await sidebar.evaluate(element => element.inert), false);
  await page.locator('.rail a[data-v="find"]').click();
  assert.equal(await page.evaluate(() => ui.view), "find");
  assert.match(await page.locator('.load-status').textContent(),/Loading opportunities/);
  assert.equal(await page.locator('.load-skeleton-row span').first().evaluate(e => getComputedStyle(e).animationName), 'none');
  assert.equal(await page.locator('#findForm').isVisible(), true);
  assert.equal(await page.locator('#search-results').count(), 0, 'An empty cache is not an empty organization');
  await page.clock.fastForward(8050); await page.clock.runFor(60);
  assert.match(await page.locator('.load-status').textContent(),/Still loading opportunities/);
  await page.clock.fastForward(7100); await page.clock.runFor(60);
  assert.match(await page.locator('.load-status').textContent(),/Couldn’t load opportunities/);
  assert.equal(await page.evaluate(() => firebaseMock.listens("events")),1);
  await page.getByRole('button',{name:'Try again',exact:true}).click();
  assert.equal(await page.evaluate(() => firebaseMock.listens("events")),2);
  assert.equal(await page.evaluate(() => firebaseMock.listens("notices")),1);
  await page.getByRole('link',{name:'Help',exact:true}).click();
  await page.getByRole('heading',{name:'Help',exact:true}).waitFor();
  await page.evaluate(() => {
    for (const name of ["events","regs","announcements","notices","concerns","clubs","memberships","hourLogs","users","organizers","invites"]) firebaseMock.push(name,[]);
    firebaseMock.doc("settings/org",null);
  });
  await page.clock.runFor(80);
  await page.locator('.rail a[data-v="find"]').click();
  assert.equal(await page.locator('#findForm').isVisible(), true);
  assert.equal(await page.locator('.load-skeleton').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

for (const timing of ["initial read","after synchronization"]){
  test("a terminal organizer denial " + timing + " leaves other pages active and retries only the failed feed", async t => {
    const page = await livePage(t);
    if (timing === "initial read") await page.evaluate(() => firebaseMock.defer("organizers"));
    await page.evaluate(initialRecords,"volunteer");
    await page.evaluate(() => firebaseMock.fail("organizers","permission-denied"));
    await page.clock.runFor(100);
    await page.locator(".pv-greeting h1").waitFor();
    assert.match(await page.locator("#sync-status").textContent(), /Some records unavailable/);
    for (const view of ["shifts","hours","news","profile","help","find"]){
      await page.locator(`a[data-act="nav"][data-v="${view}"]`).first().click();
      assert.equal(await page.evaluate(() => ui.view),view);
      assert.equal(await page.locator("#main h1").isVisible(),true);
    }
    await page.locator("#main").getByRole("button",{name:"View sync details"}).click();
    assert.match(await page.locator("#modal").textContent(),/organizer verification.*permission-denied/s);
    await page.locator("#modal").getByRole("button",{name:"Retry unavailable records"}).click();
    assert.equal(await page.evaluate(() => firebaseMock.listens("organizers")),2);
    assert.equal(await page.evaluate(() => firebaseMock.listens("regs")),1);
    await page.evaluate(() => firebaseMock.push("organizers",seed().users.filter(u => u.role === "coordinator")));
    await page.clock.runFor(100);
    assert.equal(await page.locator("#sync-status").textContent(),"Connected");
    await page.locator('.rail a[data-v="dashboard"]').click();
    await page.locator('.pv-recommendation button[data-act="signup"]').first().click();
    await page.getByRole("dialog",{name:"Sign up for this shift?"}).waitFor();
  });
}

test('sign-in submits once, preserves input after failure and observes the Firebase rate-limit cooldown', async t => {
  const page = await livePage(t);
  await page.evaluate(() => firebaseMock.signedOut());
  await page.locator('.landing-actions a[href="#login"]').click();
  await page.locator('#li-email').fill('user@example.org');
  await page.locator('#li-pass').fill('demo1234');
  const submit = page.locator('#loginForm [type="submit"]');
  await submit.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => firebaseMock.signIns), 1);
  assert.equal(await submit.textContent(), 'Sign in');
  await page.clock.fastForward(250);
  assert.equal(await submit.textContent(), 'Signing in…');
  await page.evaluate(() => firebaseMock.rejectSignIn({code:'auth/too-many-requests'}));
  await page.waitForFunction(() => document.getElementById('li-err').textContent.includes('30 seconds'));
  assert.equal(await submit.isDisabled(), true);
  assert.equal(await page.locator('#li-email').inputValue(), 'user@example.org');
  await page.clock.fastForward(30030);
  assert.equal(await submit.isEnabled(), true);
});

test('volunteer sign-up waits for confirmation, survives a redraw and suppresses duplicate writes', async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "volunteer");
  await page.waitForSelector('.pv-recommendation');
  const signUp = page.locator('.pv-recommendation [data-act="signup"]').first();
  const eventId = Number(await signUp.getAttribute('data-id'));
  await signUp.focus(); await page.keyboard.press('Enter');
  const prompt = page.getByRole('dialog',{name:'Sign up for this shift?'});
  const confirm = prompt.locator('#confirm-action');
  assert.equal(await page.evaluate(() => document.activeElement.textContent),'Go back');
  await page.keyboard.press('Escape');
  assert.equal(await prompt.isVisible(),false);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length),0);
  assert.equal(await signUp.evaluate(el=>el===document.activeElement),true);
  await signUp.click();
  await confirm.click();
  await confirm.dispatchEvent('click');
  await page.keyboard.press('Escape');
  await page.clock.fastForward(250);
  assert.equal(await confirm.textContent(), 'Saving your sign-up…');
  await page.evaluate(() => {
    const record = firebaseMock.batches[0].changes[0].record;
    firebaseMock.push('regs',[record],{pending:[record.id]});
  });
  await page.clock.fastForward(70);
  assert.equal(await page.evaluate(id => !!myReg(currentUser().id,id), eventId), false);
  assert.equal(await signUp.isDisabled(), true);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 1);
  await page.evaluate(() => firebaseMock.batches[0].reject({code:'unavailable'}));
  await page.waitForFunction(() => document.querySelector('#confirmation-error').textContent.includes("Couldn't complete"));
  assert.equal(await confirm.isEnabled(), true);
  await confirm.click();
  await page.evaluate(() => {
    const batch = firebaseMock.batches[1];
    batch.resolve();
    firebaseMock.push('regs',[batch.changes[0].record]);
  });
  await page.waitForFunction(id => myReg(currentUser().id,id)?.status === 'registered', eventId);
  assert.match(await page.locator('#toast').textContent(), /You're signed up/);
});

test('coordinator check-in sends one batch and updates the roster only after confirmation', async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords, "coordinator");
  await page.waitForSelector('.rail a[data-v="events"]');
  await page.locator('.rail a[data-v="events"]').click();
  await page.locator('.subtabs a[data-v="checkin"]').click();
  await page.locator('#ci-ev').selectOption('902');
  const bulk = page.getByRole('button',{name:'Mark everyone else present'});
  await bulk.click();
  assert.equal(await page.evaluate(() => firebaseMock.batches.length),0);
  await page.getByRole('button',{name:'Confirm attendance'}).click();
  await page.clock.fastForward(250);
  assert.equal(await page.getByRole('button',{name:'Saving attendance…'}).isDisabled(), true);
  assert.ok(await page.locator('[data-act="mark"][data-v="attended"]').first().isDisabled());
  assert.equal(await page.evaluate(() => state.regs.filter(r => r.status === 'attended').length), 0);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 1);
  assert.equal(await page.evaluate(() => firebaseMock.batches[0].changes.length), 2);
  await page.evaluate(() => firebaseMock.batches[0].resolve());
  await page.waitForFunction(() => state.regs.filter(r => r.status === 'attended').length === 2);
  assert.match(await page.locator('#toast').textContent(), /Marked 2 volunteers present/);
});

test('recurring events share one commit and a failed save keeps the event form intact', async t => {
  const page = await livePage(t, {viewport:{width:390,height:850}});
  await page.evaluate(initialRecords, "coordinator");
  await page.getByRole('button',{name:'New event',exact:true}).click();
  await page.locator('#ef-title').fill('Garden cleanup series');
  await page.locator('#ef-loc').fill('Community Garden');
  await page.locator('#ef-desc').fill('Remove litter and sort recyclables.');
  await page.locator('.event-form-options > summary').click();
  await page.locator('#ef-zip').fill('20001');
  await page.locator('#ef-repeat').selectOption('2');
  const submit = page.locator('#eventForm [type="submit"]');
  await submit.click();
  const prompt = page.getByRole('dialog',{name:'Create this event?'});
  assert.match(await prompt.textContent(),/Creates 3 weekly events/);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length),0);
  await prompt.getByRole('button',{name:'Go back'}).click();
  assert.equal(await page.locator('#ef-repeat').inputValue(),'2');
  await submit.click();
  const confirm = prompt.locator('#confirm-action');
  await confirm.click();
  await page.clock.fastForward(250);
  assert.equal(await confirm.textContent(), 'Creating event…');
  assert.equal(await page.evaluate(() => firebaseMock.batches.length), 1);
  assert.equal(await page.evaluate(() => new Set(firebaseMock.batches[0].changes.map(c => c.path)).size), 3);
  assert.equal(await page.evaluate(() => state.events.some(e => e.title === 'Garden cleanup series')), false);
  await page.evaluate(() => firebaseMock.batches[0].reject({code:'permission-denied'}));
  assert.match(await prompt.locator('#confirmation-error').textContent(), /Couldn't save the event/);
  assert.equal(await page.locator('#ef-title').inputValue(), 'Garden cleanup series');
  assert.equal(await confirm.isEnabled(), true);
  await confirm.click();
  await page.evaluate(() => firebaseMock.batches[1].resolve());
  await page.waitForFunction(() => state.events.filter(e => e.title === 'Garden cleanup series').length === 3);
  assert.equal(await page.locator('#eventForm').count(), 0);
  assert.match(await page.locator('#toast').textContent(), /was created for 3 weeks/);
});


test('a signed-in volunteer sees example shifts while verification protects shared records', async t => {
  const page = await livePage(t);
  await page.evaluate(() => {
    firebaseMock.user("pending-volunteer", false);
    firebaseMock.doc("users/pending-volunteer", {...seed().users[1],id:"pending-volunteer"});
  });
  assert.equal(await page.locator('h1').textContent(),'Volunteer workspace');
  assert.equal(await page.evaluate(() => firebaseMock.singleReads),1);
  assert.ok(await page.locator('.activity-row').count() > 0);
  await page.getByRole('heading', {name:'Verify your email'}).waitFor();
  for (const view of ["find","shifts","hours","news","dashboard"]){
    await page.locator(`.rail a[data-v="${view}"]`).click();
    assert.equal(await page.evaluate(() => ui.view),view);
  }
  assert.equal(await page.evaluate(() => DB.live),false);
  assert.equal(await page.evaluate(() => firebaseMock.batches.length),0);
  await page.getByRole('button', {name:'Check verification'}).click();
  assert.match(await page.locator('#toast').textContent(), /still unverified/);
  await page.evaluate(() => { firebaseMock.emailVerified = true; });
  await page.getByRole('button', {name:'Check verification'}).click();
  await page.waitForFunction(() => Cloud.loadPhase === "profile" && !Cloud.verificationUser);
});

test('text remains literal in the event list and exported spreadsheet fields', async t => {
  const page = await helper.page(t);
  await helper.signIn(page, 2);
  const results = await page.evaluate(() => {
    const title = 'Service <strong>Workshop</strong>';
    const node = document.createElement("div");
    const event = {...state.events[0], title};
    node.innerHTML = eventMini(event);
    return {title:node.querySelector('h3').textContent, markup:node.querySelector('h3 strong') !== null,
      csv:toCSV([['+Community Centre','Line one\rLine two',-12,'O’Connor']])};
  });
  assert.equal(results.title, 'Service <strong>Workshop</strong>');
  assert.equal(results.markup, false);
  assert.equal(results.csv, `"'+Community Centre","Line one\rLine two",-12,O’Connor`);
});

test("sign-in plays and pauses its local film and respects a change to reduced motion", async t => {
  const page = await livePage(t,{viewport:{width:1280,height:850}});
  await page.evaluate(() => firebaseMock.signedOut());
  await page.locator('.landing-actions a[href="#login"]').click();
  await page.waitForFunction(() => {
    const v = document.querySelector(".auth-scene video"); return v && !v.paused && v.readyState >= 2;
  });
  await page.getByRole("button",{name:"Pause motion"}).click();
  assert.equal(await page.locator(".auth-scene video").evaluate(v => v.paused),true);
  await page.getByRole("button",{name:"Play motion"}).click();
  await page.waitForFunction(() => !document.querySelector(".auth-scene video").paused);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.waitForFunction(() => document.querySelector(".auth-scene video").paused);
  assert.equal(await page.locator(".auth-scene video").isVisible(),false);
  assert.equal(await page.locator(".auth-scene img").evaluate(i => i.complete && i.naturalWidth > 1000),true);
  await page.reload();
  assert.equal(await page.locator(".auth-scene video").getAttribute("src"),null);
});

test("a refused profile save keeps the draft and confirms only a successful retry", async t => {
  const page = await livePage(t);
  await page.evaluate(initialRecords,"volunteer");
  await page.locator('.pv-profile').click();
  const name = page.locator("#p-name"), submit = page.getByRole("button",{name:"Save profile"});
  await name.fill("River Morgan"); await submit.click();
  await page.locator('#profileForm button[type="submit"]').dispatchEvent("click");
  assert.equal(await page.evaluate(() => firebaseMock.batches.length),1);
  assert.notEqual(await page.evaluate(() => currentUser().name),"River Morgan");
  await page.evaluate(() => firebaseMock.batches[0].reject({code:"permission-denied"}));
  await page.waitForFunction(() => document.querySelector("#toast").textContent.includes("Couldn’t save"));
  assert.equal(await name.inputValue(),"River Morgan");
  assert.doesNotMatch(await page.locator("#toast").textContent(),/Profile saved/);
  await submit.click();
  await page.evaluate(() => firebaseMock.batches[1].resolve());
  await page.waitForFunction(() => currentUser().name === "River Morgan");
  assert.match(await page.locator("#toast").textContent(),/Profile saved/);
});
