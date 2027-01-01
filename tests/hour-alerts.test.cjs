const test = require("node:test");
const assert = require("node:assert/strict");
const Pace = require("../volunteerhub-web/vh-web/js/pace");
const club = {
  id: 1,
  name: "Service Club",
  short: "SC",
  req: { label: "Fall", start: "2026-11-01", end: "2026-11-21", hours: 20 },
};

test("pace includes equality, respects term boundaries, small goals and Central dates", () => {
  const progress = (earned, date, extra) => Pace.progress({ ...club.req, ...extra }, earned, date);
  assert.equal(progress(8, "2026-11-11").behind, true);
  assert.equal(progress(8.25, "2026-11-11").behind, false);
  assert.equal(progress(8, "2026-11-11", { alertGap: 2.25 }).behind, false);
  assert.equal(progress(0, "2026-10-31").behind, false);
  assert.equal(progress(0, "2026-11-01").expected, 0);
  assert.equal(progress(18, "2026-11-21").behind, true);
  assert.equal(progress(20, "2026-11-21").status, "Complete");
  assert.equal(progress(0, "2026-11-22").status, "Term ended");
  assert.equal(progress(0, "2026-11-21", { hours: 0.5 }).threshold, 0.5);
  assert.equal(Pace.progress(null, 0).behind, false);
  assert.equal(progress(0, "2026-11-11", { start: "2026-02-30" }).behind, false);
  assert.equal(Pace.today(new Date("2026-11-11T03:00:00Z")), "2026-11-10");
});
test("only attended club shifts and approved in-term logs contribute to the shortfall", () => {
  const events = [
    [1, 1, "2026-11-02"],
    [2, 2, "2026-11-02"],
    [3, 1, "2026-10-31"],
    [4, 1, "2026-11-20"],
  ].map(([id, clubId, date]) => ({ id, clubId, date }));
  const regs = [1, 2, 3, 4].map(eventId => ({ eventId, userId: "u", status: "attended", hours: 1.25 }));
  regs.push({ eventId: 1, userId: "u", status: "registered", hours: 4 });
  const logs = ["approved", "pending", "rejected"].map(status => ({
    clubId: 1,
    userId: "u",
    date: "2026-11-05",
    status,
    hours: 2,
  }));
  assert.deepEqual(Pace.totals(club, events, regs, logs, "2026-11-11").get("u"), {
    eventHours: 1.25,
    approved: 2,
    pending: 2,
  });
});
test("reminder previews exclude the owner, the sender, and members on pace", () => {
  const members = [
    ["owner", "owner"],
    ["sender", "officer"],
    ["member", "member"],
    ["on-pace", "member"],
  ].map(([userId, role]) => ({ userId, name: userId, role }));
  const logs = [{ userId: "on-pace", clubId: 1, date: "2026-11-11", status: "approved", hours: 10 }];
  const rows = Pace.reminderCandidates(
    { ...club, createdBy: "owner" },
    members,
    [],
    [],
    logs,
    "sender",
    "2026-11-11"
  );
  assert.deepEqual(
    rows.map(row => row.userId),
    ["member"]
  );
  const notice = Pace.reminder(
    club,
    rows[0].userId,
    rows[0].earned,
    rows[0].expected,
    "2026-11-11T15:00:00Z"
  );
  assert.equal(notice.read, false);
  assert.equal(notice.kind, "hourReminder");
  assert.match(notice.body, /expected total today is 10 hours/);
});
