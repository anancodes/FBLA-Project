"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  duration,
  plusDays,
  serviceTime,
  shiftInstant,
  scheduleLocked,
  maxShiftHours,
} = require("../volunteerhub-web/vh-web/js/shift-time");

test("weekly events keep their weekday through both clock changes and across years", () => {
  assert.equal(plusDays("2026-10-30", 7), "2026-11-06");
  assert.equal(plusDays("2027-03-12", 7), "2027-03-19");
  assert.equal(plusDays("2027-12-31", 7), "2028-01-07");
  assert.equal(plusDays("2028-03-01", -1), "2028-02-29");
});

test("service dates follow Chicago even when the device clock uses UTC", () => {
  assert.equal(serviceTime(Date.parse("2027-01-01T05:59Z")), "2026-12-31T23:59");
  assert.equal(serviceTime(Date.parse("2027-06-01T05:00Z")), "2027-06-01T00:00");
  assert.equal(shiftInstant("2026-11-01", "01:30"), Date.parse("2026-11-01T06:30Z"));
  assert.equal(duration({ start: "08:00", end: "20:00" }), maxShiftHours);
  assert.equal(duration({ start: "09:15", end: "10:45" }), 1.5);
});

test("only an attendance decision locks an event schedule", () => {
  const original = { date: "2027-04-01", start: "09:00", end: "11:00" };
  const next = { ...original, date: "2027-04-02" };
  for (const status of ["no-show", "attended"]) {
    assert.equal(scheduleLocked(original, next, [{ status }]), true);
    assert.equal(scheduleLocked(original, { ...original, end: "10:00" }, [{ status }]), true);
    assert.equal(scheduleLocked(original, { ...original, title: "New title" }, [{ status }]), false);
  }
  assert.equal(scheduleLocked(original, next, [{ status: "registered" }, { status: "waitlist" }]), false);
});
