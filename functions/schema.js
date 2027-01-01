"use strict";
const { z } = require("zod");
const rules = require("../volunteerhub-web/vh-web/js/input-rules");
const { maxShiftHours } = require("../volunteerhub-web/vh-web/js/shift-time");

// Only the fields listed here cross the API boundary. Roles, ownership, hour
// totals and server timestamps are derived inside the transaction.
const object = z.strictObject;
// Numeric resource IDs and opaque Auth UIDs must never be interchanged.
const id = z.int().positive();
const uid = z.string().regex(/^[\w-]{1,128}$/);
// Single-line values reject controls. Free text also permits tabs and line breaks.
const line = (min, max) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine(value => !rules.lineControls.test(value));
const body = (min, max) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine(value => !rules.bodyControls.test(value));
// ZIP codes are strings so a leading zero survives round trips.
const zip = z.string().regex(/^\d{5}$/);
const address = line(5, rules.emailLimit).regex(rules.email).toLowerCase();
const phone = line(0, 30).refine(v => !v || /^\d{10}$/.test(rules.phoneDigits(v)));
const date = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const quarter = z.number().min(0.25).multipleOf(0.25);
const skills = z
  .array(z.enum(["Lifting", "Driving", "Spanish", "Tutoring", "Cooking", "Tech", "First Aid"]))
  .max(7);
// Private contact details stay on the profile. Public directory fields are
// selected separately by directory.js.
const person = {
  name: line(2, 80),
  phone,
  zip: zip.or(z.literal("")),
  emergency: line(0, 100),
  skills,
  availability: z.array(z.enum(["Weekday mornings", "Weekday evenings", "Weekends"])).max(3),
};
// A null term disables the goal. Hours and the alert gap use quarter hours.
// emailAlerts is accepted for older clients. Reminders require a manual send.
const term = object({
  hours: quarter.max(500),
  label: line(2, 30),
  start: date,
  end: date,
  emailAlerts: z.boolean().optional(),
  alertGap: quarter.optional(),
})
  .refine(r => r.end > r.start && (r.alertGap ?? 0) <= r.hours)
  .nullable();
const club = {
  name: line(2, 80),
  short: line(2, 6)
    .toUpperCase()
    .regex(/^[A-Z0-9]+$/),
  about: body(20, 1000),
  visibility: z.enum(["private", "public"]),
  contact: address,
};
// address is structured input. The server rebuilds location and ZIP from it.
// addressProof authenticates optional coordinates and is never stored on the event.
const event = {
  id,
  title: line(3, 80),
  category: z.enum(["Food Pantry", "Tutoring", "Environment", "Senior Support", "Fundraising", "Other"]),
  location: line(1, 260),
  venueName: line(0, 80).optional(),
  zip: zip.or(z.literal("")).optional(),
  date,
  start: time,
  end: time,
  slots: z.int().min(1).max(200),
  address: object({ street: line(1, 100), city: line(1, 60), state: line(2, 2), zip })
    .refine(require("../volunteerhub-web/vh-web/js/event-address").valid)
    .optional(),
  addressProof: z
    .string()
    .max(1000)
    .regex(/^[\w-]+\.[\w-]+$/)
    .optional(),
  clubId: id.nullable(),
  skills,
  desc: body(0, 2000),
  bring: line(0, 120).optional(),
  wear: line(0, 120).optional(),
  minAge: z.int().min(0).max(21).nullish(),
};
// Event invitation tokens are distinct from membership codes and email codes.
const code = z.string().regex(/^[0-9a-f]{48}$/);
const comments = body(0, 500).optional();
const addressQuery = line(5, 180).regex(/^\d[\w/-]*\s+\S/);
// Reuse the request ID for retries of the same operation. Cursors belong
// to the server and are only echoed back for the next page.
const requestId = z.uuid();
const cursor = line(1, 250)
  .regex(/^[\w-]+$/)
  .optional();
const page = { limit: z.int().min(1).max(50).default(25), cursor };
const announcement = {
  id,
  title: line(3, 100),
  body: body(10, 3000),
  audience: z.string().regex(/^[1-9]\d{0,15}$/),
};
const report = z.enum([
  "Asks for money, bank details, or ID numbers",
  "Doesn't seem like a real organization",
  "Feels unsafe",
  "Wrong date, time, or place",
  "Something else",
]);
const schemas = {
  verificationStatus: object({}),
  sendVerificationCode: object({}),
  verifyEmailCode: object({ code: z.string().regex(/^\d{6}$/) }),
  ready: object({}),
  createProfile: object({ ...person, ageConfirmed: z.literal(true) }),
  saveProfile: object({
    ...person,
    skills: person.skills.optional(),
    availability: person.availability.optional(),
    emergency: person.emergency.optional(),
    contactEmail: address.or(z.literal("")).optional(),
    hourGoal: z.int().min(1).max(10000).optional(),
  }),
  finishTour: object({}),
  upgradeGuest: object({}),
  lookupEventAddress: object({ query: addressQuery, clubId: id.nullable() }),
  demoAddress: object({ query: addressQuery }),
  requestOrganizer: object({}),
  reviewOrganizer: object({ userId: uid, approve: z.boolean() }),
  deleteCheck: object({}),
  deleteProfile: object({ confirm: z.literal(true) }),
  saveSettings: object({ name: line(2, 60), zip, about: body(0, 160), contact: address.optional() }),
  createClub: object({ id, ...club, req: term.optional() }),
  archiveClub: object({ clubId: id, confirm: z.literal(true), name: line(2, 80) }),
  editClub: object({ clubId: id, ...club }),
  setGoal: object({ clubId: id, req: term }),
  previewHourReminders: object({ clubId: id }),
  sendHourReminders: object({
    clubId: id,
    date,
    userIds: z.array(uid).min(1).max(240),
    confirm: z.literal(true),
  }),
  joinClub: object({
    code: line(9, 19)
      .toUpperCase()
      .regex(/^[A-Z0-9]{2,6}-(?:[A-Z0-9]{6}|[A-Z0-9]{12})$/),
  }),
  rotateCode: object({ clubId: id }),
  removeMember: object({ clubId: id, userId: uid, confirm: z.literal(true) }),
  demoteOfficer: object({ clubId: id, userId: uid }),
  addOfficer: object({ clubId: id, address }),
  creditClubHours: object({
    id,
    clubId: id,
    userId: uid,
    date,
    hours: quarter.max(24),
    activity: body(10, 400),
  }),
  submitHours: object({
    id,
    clubId: id,
    date,
    hours: quarter.max(24),
    place: line(2, 160),
    activity: body(10, 1000),
    supervisor: line(2, 80),
    contact: address.or(phone.refine(Boolean)),
  }),
  importSchoolinksHours: object({
    clubId: id,
    pdf: z
      .string()
      .min(8)
      .max(699052)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    rows: z.array(z.int().min(0).max(99)).min(1).max(100),
    confirm: z.literal(true),
  }),
  approveHourBatch: object({ clubId: id, ids: z.array(id).min(1).max(80), confirm: z.literal(true) }),
  withdrawHours: object({ id }),
  reviewHours: object({ id, status: z.enum(["approved", "rejected"]), note: body(0, 240).optional() }),
  createEvents: object({ event: object(event), repeat: z.int().min(0).max(12).default(0) }),
  editEvent: object({ event: object(event), requestId }),
  deleteEvent: object({ eventId: id, confirm: z.literal(true) }),
  createLink: object({ eventId: id }),
  revokeLink: object({ code }),
  eventPreview: object({ code }),
  register: z.union([
    object({ eventId: id, comments }),
    object({ code, comments }),
    object({ code, comments, name: line(2, 80), email: address, ageConfirmed: z.literal(true) }),
  ]),
  cancel: object({ eventId: id, userId: uid.optional() }),
  walkIn: object({ eventId: id, userId: uid, hours: z.number().positive().max(maxShiftHours) }),
  // A single change checks fromStatus. Bulk check-in uses the roster version
  // and expected count captured when the organizer reviewed the list.
  attendance: object({
    eventId: id,
    userId: uid,
    fromStatus: z.enum(["attended", "no-show", "registered"]).optional(),
    status: z.enum(["attended", "no-show", "registered"]).optional(),
    hours: z.number().min(0).max(maxShiftHours),
  }),
  checkInAll: object({
    eventId: id,
    expected: z.int().min(1).max(200),
    hours: z.number().positive().max(maxShiftHours),
    rosterVersion: line(1, 100),
  }),
  myEvents: object({ eventIds: z.array(id).max(50) }),
  positions: object({ eventIds: z.array(id).max(50) }),
  reportEvent: object({ id, eventId: id, reason: report, details: body(0, 500) }),
  resolveConcern: object({ id }),
  postAnnouncement: object(announcement),
  deleteAnnouncement: object({ id, confirm: z.literal(true) }),
  postClubAnnouncement: object({ clubId: id, body: body(1, 2000), requestId }),
  clubAnnouncementList: object(page),
  readInbox: object({
    announcements: z.array(id).max(100),
    notices: z.array(line(1, 230).regex(/^[\w-]+$/)).max(100),
    clubs: z.array(line(1, 180).regex(/^[\w-]+$/)).max(50),
  }),
  audit: object({ clubId: id.nullable(), ...page }),
};
module.exports = { schemas };
