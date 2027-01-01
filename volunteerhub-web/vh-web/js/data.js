/*
 * Sample workspace and profile defaults. VENUES offsets are miles from the demo
 * ZIP centroid. EVENT_INFO supplies preparation notes and age requirements.
 * Live sessions start from emptyWorkspace in store.js and never seed this data.
 */
"use strict";

const KEY = "volunteerhub-demo-v1";
const AVAIL = ["Weekday mornings", "Weekday evenings", "Weekends"];
const DEFAULT_HOUR_GOAL = 60;
function personalHourGoal(user) {
  const goal = user?.hourGoal;
  return Number.isSafeInteger(goal) && goal >= 1 && goal <= 10000 ? goal : DEFAULT_HOUR_GOAL;
}
const DEFAULT_HOME_ZIP = "20001";
const VENUES = [
  {
    name: "Main Pantry Warehouse",
    east: 0,
    north: 0,
    address: "1420 Mill Street",
    parking: "Free lot behind the building.",
    access: "Ground floor and wheelchair accessible. Most tasks involve standing.",
  },
  {
    name: "St. Mark's Community Kitchen",
    east: 0.6,
    north: -0.4,
    address: "310 Church Street",
    parking: "Street parking on Church Street; free after 5 PM.",
    access: "Ramp at the side entrance. Kitchen work is standing.",
  },
  {
    name: "Eastside Library",
    east: 3.5,
    north: 0.5,
    address: "88 Harper Avenue",
    parking: "City lot across the street.",
    access: "Elevator to all floors and accessible restrooms.",
  },
  {
    name: "Lincoln Elementary Parking Lot",
    east: 4.2,
    north: -1.0,
    address: "700 Lincoln Way",
    parking: "Park on Elm Street; the lot is used for the event.",
    access: "Outdoors on pavement. Some lifting of 20-pound boxes.",
  },
  {
    name: "Miller Creek Trailhead",
    east: 1.0,
    north: 9.0,
    address: "Miller Creek Road at Route 9",
    parking: "Gravel lot at the trailhead.",
    access: "Unpaved, uneven trail. Not wheelchair accessible.",
  },
  {
    name: "Northgate Mall, Center Court",
    east: -0.5,
    north: 6.5,
    address: "4400 Northgate Boulevard",
    parking: "Mall parking garage, levels 2–4.",
    access: "Indoors, step-free.",
  },
  {
    name: "Riverside Park Pavilion",
    east: 0.8,
    north: -2.5,
    address: "5 Front Street",
    parking: "Free parking along Front Street.",
    access: "Paved paths to the pavilion. Outdoors.",
  },
  {
    name: "Oakwood Senior Center",
    east: -7.5,
    north: 0.8,
    address: "2050 Oakwood Drive",
    parking: "Visitor spaces at the main entrance.",
    access: "Step-free building with accessible restrooms.",
  },
];
// Matches "Eastside Library, Room B" to the "Eastside Library" venue.
const venueOf = e =>
  VENUES.find(v => e.location === v.name || e.location.startsWith(v.name + ",")) || {
    name: e.location,
    address: "",
    parking: "",
    access: "",
  };

const EVENT_INFO = {
  "Saturday Food Sort": {
    bring: "A water bottle.",
    wear: "Closed-toe shoes and clothes that can get dusty.",
    minAge: 14,
  },
  "After-School Homework Help": {
    bring: "Nothing. Supplies are provided.",
    wear: "Casual clothes.",
    minAge: 16,
  },
  "Miller Creek Cleanup": {
    bring: "Water and sunscreen. Gloves and bags are provided.",
    wear: "Long pants and sturdy shoes.",
    minAge: 12,
  },
  "Senior Grocery Delivery": {
    bring: "A valid driver's license and your own car.",
    wear: "Casual clothes.",
    minAge: 18,
  },
  "Community Dinner Prep": { bring: "A hair tie or hat.", wear: "Closed-toe shoes.", minAge: 14 },
  "Tech Help Desk for Seniors": { bring: "Nothing needed.", wear: "Casual clothes.", minAge: 14 },
  "Fall 5K Check-In": {
    bring: "A water bottle.",
    wear: "Layers. A volunteer T-shirt is provided.",
    minAge: 12,
  },
  "Mobile Pantry Distribution": {
    bring: "Work gloves, if you have them.",
    wear: "Closed-toe shoes.",
    minAge: 14,
  },
  "ESL Conversation Circle": {
    bring: "Nothing. Conversation guides are provided.",
    wear: "Casual clothes.",
    minAge: 16,
  },
  "Neighborhood Health Fair": { bring: "Nothing needed.", wear: "Business casual.", minAge: 16 },
};

function seed() {
  let s = 11;
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  const users = [
    {
      id: 1,
      name: "Jordan Reyes",
      email: "jordan.reyes@example.org",
      phone: "555-201-4410",
      role: "coordinator",
      skills: [],
      availability: [],
      org: "",
      verified: true,
      verifiedAt: addDays(-60),
      admin: true,
    }, // admin: can verify other organizers
    {
      id: 2,
      name: "Maya Chen",
      email: "maya.chen@example.org",
      phone: "555-318-0927",
      role: "volunteer",
      skills: ["Tutoring", "Tech", "Spanish"],
      availability: ["Weekday evenings", "Weekends"],
    },
  ];
  const people = [
    ["Liam Okafor", ["Lifting", "Driving"]],
    ["Sofia Martinez", ["Spanish", "Cooking"]],
    ["Ethan Brooks", ["Tech", "Tutoring"]],
    ["Aisha Rahman", ["First Aid", "Cooking"]],
    ["Noah Kim", ["Lifting"]],
    ["Grace Thompson", ["Tutoring", "Spanish"]],
    ["Lucas Silva", ["Driving", "Lifting"]],
    ["Priya Patel", ["Tech", "First Aid"]],
    ["Owen Murphy", ["Cooking", "Lifting"]],
    ["Zoe Williams", ["Tutoring"]],
    ["Daniel Nguyen", ["Driving", "Tech"]],
    ["Hannah Lee", ["First Aid", "Spanish"]],
  ];
  people.forEach(([n, sk], i) =>
    users.push({
      id: i + 3,
      name: n,
      email: n.toLowerCase().replace(" ", ".") + "@example.org",
      phone: `555-${410 + i * 23}-${String(1200 + i * 617).slice(0, 4)}`,
      role: "volunteer",
      skills: sk,
      availability: [AVAIL[i % 3], AVAIL[(i + 1) % 3]],
    })
  );
  const tpl = [
    [
      "Saturday Food Sort",
      "Food Pantry",
      "09:00",
      "12:00",
      "Main Pantry Warehouse",
      12,
      ["Lifting"],
      "Sort and shelve donated groceries for the weekly distribution.",
    ],
    [
      "After-School Homework Help",
      "Tutoring",
      "15:30",
      "17:30",
      "Eastside Library, Room B",
      6,
      ["Tutoring"],
      "Help students in grades 3–8 with homework and reading.",
    ],
    [
      "Miller Creek Cleanup",
      "Environment",
      "08:00",
      "11:00",
      "Miller Creek Trailhead",
      15,
      [],
      "Pick up litter and clear invasive plants along the creek trail. Gloves provided.",
    ],
    [
      "Senior Grocery Delivery",
      "Senior Support",
      "10:00",
      "13:00",
      "Main Pantry Warehouse",
      5,
      ["Driving"],
      "Deliver grocery boxes to homebound seniors on the north-side route.",
    ],
    [
      "Community Dinner Prep",
      "Food Pantry",
      "16:00",
      "19:00",
      "St. Mark's Community Kitchen",
      8,
      ["Cooking"],
      "Prep and serve a hot meal for about 120 neighbors.",
    ],
    [
      "Tech Help Desk for Seniors",
      "Senior Support",
      "13:00",
      "15:00",
      "Oakwood Senior Center",
      4,
      ["Tech"],
      "Help older adults with phones, email, and video calls.",
    ],
    [
      "Fall 5K Check-In",
      "Fundraising",
      "07:00",
      "10:00",
      "Riverside Park Pavilion",
      10,
      [],
      "Staff registration tables and water stations at our annual fundraiser run.",
    ],
    [
      "Mobile Pantry Distribution",
      "Food Pantry",
      "14:00",
      "17:00",
      "Lincoln Elementary Parking Lot",
      14,
      ["Lifting", "Spanish"],
      "Hand out produce boxes at our pop-up pantry.",
    ],
    [
      "ESL Conversation Circle",
      "Tutoring",
      "18:00",
      "19:30",
      "Eastside Library, Room A",
      5,
      ["Spanish"],
      "Lead small-group English conversation practice for adult learners.",
    ],
    [
      "Neighborhood Health Fair",
      "Senior Support",
      "09:00",
      "13:00",
      "Oakwood Senior Center",
      8,
      ["First Aid"],
      "Greet attendees and help run blood-pressure and vision screening stations.",
    ],
  ];
  const offsets = [
    -154, -147, -140, -133, -126, -119, -112, -105, -98, -91, -84, -77, -70, -63, -56, -49, -42, -35, -28,
    -21, -14, -9, -5, -2, 0, 2, 5, 8, 12, 15, 19, 26,
  ];
  const events = offsets.map((o, i) => {
    const t = tpl[i % tpl.length];
    const date = addDays(o),
      posted = addDays(Math.min(0, o - 14));
    return {
      id: i + 1,
      title: t[0],
      category: t[1],
      start: t[2],
      end: t[3],
      location: t[4],
      slots: t[5],
      skills: t[6],
      desc: t[7],
      date,
      ...EVENT_INFO[t[0]],
      postedBy: 1,
      postedAt: posted,
      updatedAt: posted,
    };
  });
  const regs = [];
  const vols = users.filter(u => u.role === "volunteer").map(u => u.id);
  events.forEach(e => {
    const past = e.date < TODAY;
    let n = Math.round(e.slots * (past ? 0.6 + rnd() * 0.35 : 0.3 + rnd() * 0.55));
    const fullDemo = e.date === addDays(5); // one full upcoming event, to demo the waitlist
    if (fullDemo) n = e.slots;
    n = Math.min(n, vols.length);
    const pool = [...vols].sort(() => rnd() - 0.5);
    if (past && !pool.slice(0, n).includes(2) && rnd() < 0.55) pool.unshift(2); // give Maya a history
    if (!past && e.category === "Tutoring") {
      const k = pool.indexOf(2);
      if (k > -1 && k < n) pool.splice(k, 1);
    } // leave tutoring open for her
    if (fullDemo) {
      const k = pool.indexOf(2);
      if (k > -1) pool.splice(k, 1);
    } // so she can try the waitlist
    if (e.date === addDays(2) && !pool.slice(0, n).includes(2)) pool.unshift(2); // a shift soon, to demo reminders
    [...new Set(pool)].slice(0, n).forEach(uid => {
      let status = "registered",
        hours = 0;
      if (past) {
        status = rnd() < 0.87 ? "attended" : "no-show";
        hours = status === "attended" ? duration(e) : 0;
      }
      regs.push({ id: regs.length + 1, userId: uid, eventId: e.id, status, hours });
    });
  });
  // Waitlists on upcoming events that are already full
  events
    .filter(e => e.date >= TODAY)
    .forEach(e => {
      const taken = regs.filter(r => r.eventId === e.id);
      if (taken.length < e.slots) return;
      vols
        .filter(id => id !== 2 && !taken.some(r => r.userId === id))
        .slice(0, 2)
        .forEach(uid =>
          regs.push({ id: regs.length + 1, userId: uid, eventId: e.id, status: "waitlist", hours: 0 })
        );
    });

  // A second organizer who has NOT been verified yet, with one listing (shows the "unverified" warning)
  const casey = {
    id: users.length + 1,
    name: "Casey Morgan",
    email: "casey@example.org",
    phone: "555-640-2291",
    role: "coordinator",
    skills: [],
    availability: [],
    org: "Northgate Holiday Helpers",
    verified: false,
  };
  users.push(casey);
  events.push({
    id: events.length + 1,
    title: "Holiday Gift Wrapping Booth",
    category: "Fundraising",
    date: addDays(9),
    start: "11:00",
    end: "15:00",
    location: "Northgate Mall, Center Court",
    slots: 6,
    skills: [],
    desc: "Wrap gifts for shoppers in exchange for donations to local families.",
    bring: "Scissors, if you have them.",
    wear: "Something festive.",
    minAge: 16,
    postedBy: casey.id,
    postedAt: addDays(-1),
    updatedAt: addDays(-1),
  });

  // The demo needs a public shift a new visitor can book at any time of day.
  events.push({
    id: events.length + 1,
    title: "Pantry Packing Shift",
    category: "Food Pantry",
    date: addDays(6),
    start: "10:00",
    end: "12:00",
    location: "Main Pantry Warehouse",
    slots: 8,
    skills: [],
    desc: "Pack grocery boxes for neighbors picking up food at the pantry.",
    bring: "Water and closed-toe shoes.",
    minAge: 14,
    postedBy: 1,
    postedAt: addDays(-1),
    updatedAt: addDays(-1),
  });

  // Sample announcements from the coordinator
  const ago = days => new Date(Date.now() - days * 86400000).toISOString();
  const announcements = [
    {
      id: 1,
      title: "Thank you for a record fall season",
      body: "Our volunteers served more hours this season than any season before. Every food sort, delivery, and tutoring session made a difference for our neighbors.",
      audience: "all",
      authorId: 1,
      at: ago(6),
    },
    {
      id: 2,
      title: "Winter coat drive starts next month",
      body: "We'll collect new and gently used coats at every Saturday Food Sort. Sign up for a sort shift if you'd like to help with intake and sizing.",
      audience: "all",
      authorId: 1,
      at: ago(2),
    },
  ];
  const mp = events.find(e => e.date >= TODAY && e.title === "Mobile Pantry Distribution");
  if (mp)
    announcements.push({
      id: 3,
      title: "Parking change for Mobile Pantry",
      body: `For the ${fmtDate(mp.date)} distribution, please park on Elm Street. The school lot will be full of produce trucks.`,
      audience: String(mp.id),
      authorId: 1,
      at: ago(1),
    });

  const org = { name: "Your Organization", contact: "events@example.org", zip: DEFAULT_HOME_ZIP, about: "" }; // sample deployment contact
  // Maya lives near the Eastside Library, so her ZIP search starts there
  const home = lookupZip(org.zip),
    near = offsetPoint(home, 3.4, 0.6);
  users.find(u => u.id === 2).zip = nearestZip(near.lat, near.lon).zip;
  users.forEach(u => {
    u.reads = [];
    u.toured = false;
    u.emergency = "";
  });
  // ----- School clubs: a HOSA chapter and an NHS chapter -----
  const termStart = addDays(-80),
    termEnd = addDays(45);
  const clubs = [
    {
      id: 1,
      name: "HOSA – Future Health Professionals",
      short: "HOSA",
      contact: "hosa@example.org",
      about: "Students preparing for careers in health care.",
      req: { hours: 10, label: "Fall term", start: termStart, end: termEnd },
      createdBy: 1,
    },
    {
      id: 2,
      name: "National Honor Society",
      short: "NHS",
      contact: "nhs@example.org",
      about: "Scholarship, service, leadership, and character.",
      req: { hours: 15, label: "Fall term", start: termStart, end: termEnd },
      createdBy: 1,
    },
  ];
  const clubCodes = { 1: "HOSA-7K2PQM", 2: "NHS-4RT9XW" };
  const memberships = [],
    hourLogs = [];
  const join = (clubId, uid, role) => {
    const u = users.find(x => x.id === uid);
    memberships.push({
      id: `${clubId}_${uid}`,
      clubId,
      userId: uid,
      role,
      name: u.name,
      email: u.email,
      joinedAt: termStart,
    });
  };
  [1, 2].forEach(c => join(c, 1, "owner"));
  join(1, 2, "member");
  join(2, 2, "officer"); // Maya: HOSA member, NHS officer
  [3, 6, 7, 10, 12, 14].forEach(uid => join(1, uid, uid === 6 ? "officer" : "member"));
  [4, 5, 8, 9, 11, 13].forEach(uid => join(2, uid, "member"));
  // Health-related events belong to HOSA; tutoring belongs to NHS
  events.forEach(e => {
    if (/Health Fair|Tech Help Desk/.test(e.title)) e.clubId = 1;
    else if (/Homework Help|ESL/.test(e.title)) e.clubId = 2;
  });
  const log = (clubId, uid, daysAgo, hours, place, activity, status, note = "") =>
    hourLogs.push({
      id: hourLogs.length + 1,
      clubId,
      userId: uid,
      name: users.find(x => x.id === uid).name,
      date: addDays(-daysAgo),
      hours,
      place,
      activity,
      supervisor: "Dana Whitfield",
      contact: "dwhitfield@example.org",
      status,
      at: addDays(-daysAgo) + "T18:00:00.000Z",
      reviewedBy: status === "pending" ? "" : "Jordan Reyes",
      reviewedAt: status === "pending" ? "" : addDays(-daysAgo + 2),
      note,
    });
  log(
    1,
    2,
    30,
    3,
    "Memorial Hospital, front desk",
    "Greeted visitors and helped families find patient rooms.",
    "approved"
  );
  log(
    1,
    2,
    4,
    2,
    "Memorial Hospital, gift shop",
    "Restocked shelves and helped run the register.",
    "pending"
  );
  log(
    1,
    3,
    12,
    4,
    "Red Cross blood drive",
    "Checked in donors and handed out snacks after donations.",
    "approved"
  );
  log(1, 7, 6, 2.5, "Riverside Nursing Home", "Led a bingo afternoon for residents.", "pending");
  log(2, 4, 9, 3, "Westside Elementary", "Tutored second graders in reading.", "pending");
  log(
    2,
    8,
    15,
    2,
    "Public library book sale",
    "Sorted donated books and staffed the checkout table.",
    "approved"
  );
  log(2, 9, 3, 5, "Habitat for Humanity build", "Helped frame walls and carry supplies.", "pending");
  log(
    2,
    11,
    20,
    1,
    "Animal shelter",
    "Walked dogs.",
    "rejected",
    "Please log at least the full shift and add your supervisor's direct email."
  );
  // A realistic mix: some members are done, some on track, some behind
  log(
    1,
    6,
    40,
    8,
    "Memorial Hospital, patient transport",
    "Pushed wheelchairs and escorted patients to appointments.",
    "approved"
  );
  log(1, 10, 25, 4, "Red Cross blood drive", "Ran the snack table and checked on donors.", "approved");
  log(1, 14, 50, 6, "Community health clinic", "Organized supply rooms and greeted patients.", "approved");
  log(2, 5, 45, 9, "Food bank warehouse", "Sorted and boxed donations.", "approved");
  log(2, 13, 35, 14, "Summer reading camp", "Read with kids and ran activity stations.", "approved");
  log(2, 9, 60, 6, "Park cleanup day", "Picked up litter and planted flowers.", "approved");

  const invites = [{ code: "DEMO7Q2M9PX4", createdBy: 1, createdAt: termStart, active: true }]; // Jordan's guest link
  return {
    v: DATA_VERSION,
    org,
    clubs,
    memberships,
    hourLogs,
    clubCodes,
    invites,
    users,
    events,
    regs,
    announcements,
    notices: [],
    reads: {},
    toured: {},
    concerns: [],
    session: { userId: null },
    prefs: { font: 15, hc: false },
  };
}
