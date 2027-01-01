"use strict";

// Events use Chicago civil time on every device. Dates are YYYY-MM-DD and times
// are 24-hour HH:mm. Convert to an instant only for deadlines and calendar files.
const serviceZone = "America/Chicago";
const serviceClock = new Intl.DateTimeFormat("en-US", {
  timeZone: serviceZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function serviceTime(at = Date.now()) {
  const parts = Object.fromEntries(serviceClock.formatToParts(at).map(({ type, value }) => [type, value]));
  return parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute;
}
function shiftInstant(date, time) {
  // Chicago is UTC-5 or UTC-6. Prefer the earlier instance of a repeated fall hour.
  const civil = date + "T" + time;
  const early = Date.parse(civil + ":00-05:00");
  return serviceTime(early) === civil ? early : early + 3600000;
}

// Use a UTC calendar anchor for recurrence. Adding 168 hours to local midnight
// can land on the previous evening when daylight saving time ends.
function plusDays(date, days) {
  const start = Date.parse(date + "T00:00Z");
  return new Date(start + days * 86400000).toISOString().slice(0, 10);
}

// Service credit is the scheduled wall-clock length in decimal hours.
const maxShiftHours = 12;
function duration(event) {
  const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  return (minutes(event.end) - minutes(event.start)) / 60;
}

// Attendance and credited hours describe the original scheduled shift.
function scheduleLocked(previous, next, roster) {
  const moved = ["date", "start", "end"].some(key => previous[key] !== next[key]);
  return moved && roster.some(row => row.status === "attended" || row.status === "no-show");
}

if (typeof module !== "undefined") {
  module.exports = { serviceTime, shiftInstant, plusDays, duration, maxShiftHours, scheduleLocked };
}
