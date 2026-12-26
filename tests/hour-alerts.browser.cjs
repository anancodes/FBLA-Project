const test = require("node:test");
const assert = require("node:assert/strict");
const helper = require("./browser-helpers.cjs");
test.before(helper.start); test.after(helper.stop);

test("club owner previews both recipients and saves a threshold that survives refresh", async t => {
  const p = await helper.page(t,{viewport:{width:390,height:844}});
  await helper.signIn(p,1);
  await p.getByRole('button',{name:'More',exact:true}).click();
  await p.locator('.rail [data-v="news"]').click();
  await p.locator('.subtabs [data-v="hour-alerts"]').click();
  assert.match(await p.locator(".mail-panel").textContent(),/Preview only/);
  await p.locator("[data-act=pacePreview]").first().click();
  const modal=p.getByRole("dialog",{name:"Hour alert preview"});
  assert.match(await modal.locator("dl").textContent(),/Owner · Bcc.*jordan\.reyes@example\.org/);
  assert.match(await modal.locator(".mail-body").textContent(),/hours behind pace/);
  await modal.getByRole("button",{name:"Close"}).click();
  await p.locator("[data-act=editHourAlerts]").first().click();
  await p.locator("#cl-alerts").check();
  await p.locator("#cl-gap").fill("501");
  await p.getByRole("button",{name:"Save alerts"}).click();
  assert.equal(await p.locator("#cl-gap").getAttribute("aria-invalid"),"true");
  await p.locator("#cl-gap").fill("1.25");
  await p.getByRole("button",{name:"Save alerts"}).click();
  await p.reload();
  await p.locator(".club-alert-panel").first().waitFor();
  assert.match(await p.locator(".club-alert-panel").first().textContent(),/Email alerts on.*1.25 hours/s);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
});
test("live settings recover from a connection failure and confirm disconnect",async t=>{
  const p=await helper.page(t);
  await helper.signIn(p,1);
  await p.evaluate(()=>{
    DB.live=true;
    window.mailCalls=[];
    GmailAlerts.request=async(action)=>{
      mailCalls.push(action);
      if (mailCalls.length===1) throw Error("Unavailable");
      return action==="disconnect" ? {connected:false} : {connected:true,sender:"team@example.org"};
    };
  });
  await p.evaluate(()=>handlers.nav("hour-alerts"));
  await p.getByRole("button",{name:"Retry connection"}).click();
  await p.getByRole("button",{name:"Disconnect Gmail"}).click();
  await p.getByRole("button",{name:"Keep connected"}).click();
  assert.deepEqual(await p.evaluate(()=>mailCalls),["status","status"]);
  await p.getByRole("button",{name:"Disconnect Gmail"}).click();
  await p.getByRole("dialog").getByRole("button",{name:"Disconnect Gmail"}).click();
  await p.getByRole("button",{name:"Connect Gmail",exact:true}).waitFor();
  assert.deepEqual(await p.evaluate(()=>mailCalls),["status","status","disconnect"]);
});
test("monthly totals reconcile with approved entries",async t=>{
  const p=await helper.page(t);
  await helper.signIn(p,2);await p.locator('.rail [data-v="shifts"]').click(); await p.locator('.subtabs [data-v="hours"]').click();
  await p.locator("#service-by-month summary").click();
  const monthly = await p.locator("#service-by-month tbody tr").evaluateAll(rows=>rows.reduce((n,tr)=>n+Number(tr.lastElementChild.textContent),0));
  assert.equal(monthly,await p.evaluate(()=>userStats(currentUser().id).hours));
  await p.locator("[data-act=logout]").click();await helper.signIn(p,1);
  assert.equal(await p.locator('.rail [data-v="reports"]').count(),0);
});

test("a missing optional mailbox explains setup without offering a broken Connect button",async t=>{
  const page=await helper.page(t);
  await helper.signIn(page,1);
  await page.evaluate(()=>{
    DB.live=true;
    GmailAlerts.request=async()=>({configured:false,connected:false});
    handlers.nav("hour-alerts");
  });
  await page.getByText("Setup needed",{exact:true}).waitFor();
  assert.equal(await page.locator("[data-act=gmailConnect]").count(),0);
  assert.match(await page.locator(".mail-panel").textContent(),/preview alerts/);
});
