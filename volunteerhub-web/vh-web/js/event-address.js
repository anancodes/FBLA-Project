"use strict";

const EventAddress = (() => {
  const states = Object.fromEntries(
    "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming|PR Puerto Rico|VI United States Virgin Islands|GU Guam|AS American Samoa|MP Northern Mariana Islands"
      .split("|")
      .map(entry => [entry.slice(0, 2), entry.slice(3)])
  );
  const streetNumber = /^\d[\w/-]*\s+\S/;
  const line = (value, max) =>
    typeof value === "string" &&
    value.trim() === value &&
    value.length > 0 &&
    value.length <= max &&
    !/[\x00-\x1f\x7f]/.test(value);
  const valid = a =>
    a &&
    line(a.street, 100) &&
    streetNumber.test(a.street) &&
    line(a.city, 60) &&
    Object.hasOwn(states, a.state) &&
    typeof a.zip === "string" &&
    /^\d{5}$/.test(a.zip);
  const same = (a, b) => a && b && ["street", "city", "state", "zip"].every(key => a[key] === b[key]);
  const display = a => `${a.street}, ${a.city}, ${a.state} ${a.zip}`;
  // Normalization is shared by the form, the Census query and provider matching.
  // Expand only whole tokens. Keep the original spelling for display and editing.
  const words = {
    st: "street",
    rd: "road",
    ln: "lane",
    ct: "court",
    cir: "circle",
    blvd: "boulevard",
    ave: "avenue",
    dr: "drive",
    pl: "place",
    hwy: "highway",
    pkwy: "parkway",
    ter: "terrace",
    trl: "trail",
    sq: "square",
    aly: "alley",
    bnd: "bend",
    brg: "bridge",
    chse: "chase",
    cmns: "commons",
    ctr: "center",
    crk: "creek",
    cres: "crescent",
    xing: "crossing",
    cv: "cove",
    expy: "expressway",
    fwy: "freeway",
    gln: "glen",
    grv: "grove",
    hbr: "harbor",
    hts: "heights",
    hl: "hill",
    hls: "hills",
    holw: "hollow",
    jct: "junction",
    lk: "lake",
    lks: "lakes",
    lndg: "landing",
    mdw: "meadow",
    mdws: "meadows",
    mnr: "manor",
    mt: "mount",
    mtn: "mountain",
    pt: "point",
    pnes: "pines",
    rdg: "ridge",
    riv: "river",
    rte: "route",
    spg: "spring",
    spgs: "springs",
    sta: "station",
    tpke: "turnpike",
    trce: "trace",
    vly: "valley",
    vw: "view",
    vlg: "village",
    n: "north",
    s: "south",
    e: "east",
    w: "west",
    ne: "northeast",
    nw: "northwest",
    se: "southeast",
    sw: "southwest",
  };
  const aliases = {
    av: "avenue",
    boul: "boulevard",
    bvd: "boulevard",
    str: "street",
    pkway: "parkway",
    pky: "parkway",
    tr: "trail",
    terr: "terrace",
    crt: "court",
    wy: "way",
  };
  const short = Object.fromEntries(Object.entries(words).map(([abbr, word]) => [word, abbr]));
  const normalize = text =>
    text
      .toLowerCase()
      .replace(/[.,]/g, " ")
      .trim()
      .split(/\s+/)
      .map(word =>
        Object.hasOwn(words, word) ? words[word] : Object.hasOwn(aliases, word) ? aliases[word] : word
      )
      .join(" ");
  // Only shorten the street suffix and directionals in a Census request. For example,
  // the word "Ranch" in Cinco Ranch is part of the street name.
  function postal(text) {
    const cleaned = text.trim().replace(/\./g, "").replace(/\s+/g, " ");
    const [street, ...rest] = cleaned.split(",");
    const parts = street.split(" ");
    const isDirection = word =>
      /^(north|south|east|west|northeast|northwest|southeast|southwest)$/.test(word);
    if (parts.length > 2 && isDirection(normalize(parts[1]))) parts[1] = short[normalize(parts[1])];
    for (let i = parts.length - 1; i >= 2; i--) {
      const word = normalize(parts[i]);
      if (!Object.hasOwn(short, word)) continue;
      if (isDirection(word)) {
        if (i === parts.length - 1 || /^\d{5}$/.test(parts[i + 1])) parts[i] = short[word];
        continue;
      }
      parts[i] = short[word];
      break;
    }
    return [parts.join(" "), ...rest].join(",").toUpperCase();
  }

  const location = (address, venueName) => (venueName ? venueName + " — " : "") + display(address);

  // The local index contains possible house-number intervals, never an assertion
  // that a building exists. The two sides of a street can have different ZIPs.
  function rangeBucket(query) {
    const street = postal(query).split(" ")[1] || "";
    return street.toLowerCase().charCodeAt(0) % 8;
  }
  function rangeMatches(query, streets, lookupZip) {
    const q = normalize(query),
      number = Number(q.split(" ")[0]);
    if (!Number.isSafeInteger(number) || number < 1) return [];
    const rows = new Map(),
      needle = q.slice(q.indexOf(" ") + 1);
    if (needle.length < 3) return [];
    for (const [name, segments] of Object.entries(streets)) {
      if (name[0].toLowerCase() !== needle[0]) continue;
      const key = normalize(name);
      if (!key.startsWith(needle) && !needle.startsWith(key + " ")) continue;
      for (const [zip, ...ranges] of segments) {
        if (
          !ranges.some(
            (low, i) => i % 2 === 0 && number % 2 === low % 2 && low <= number && number <= ranges[i + 1]
          )
        )
          continue;
        const place = lookupZip(zip);
        if (!place || place.st !== "TX") continue;
        const address = { street: number + " " + name, city: place.city, state: place.st, zip };
        const row = { address, range: true };
        if (valid(address) && (key.startsWith(needle) || exact(query, [row]))) rows.set(key + " " + zip, row);
      }
    }
    return [...rows.values()].sort((a, b) => a.address.street.length - b.address.street.length).slice(0, 5);
  }

  // Never resolve a partial street or silently choose between two towns with the same street.
  function exact(query, items) {
    const q = normalize(query);
    const matches = items.filter(({ address: a }) => {
      const street = normalize(a.street);
      if (q === street) return true;
      if (!q.startsWith(street + " ")) return false;
      const rest = q.slice(street.length + 1);
      return [
        a.zip,
        a.city,
        a.state,
        states[a.state],
        a.city + " " + a.state,
        a.city + " " + states[a.state],
      ].some(part => rest === normalize(part) || rest === normalize(part + " " + a.zip));
    });
    return matches.length === 1 ? matches[0] : null;
  }

  // Full addresses pasted from a map can still be used without a network connection.
  function pasted(text) {
    const parts = text
      .trim()
      .replace(/,?\s+(United States|USA)$/i, "")
      .match(/^(.+?),\s*([^,]+?)\s*,?\s+([A-Za-z]{2})\s+(\d{5})(?:-\d{4})?$/);
    if (!parts) return null;
    const a = {
      street: parts[1].trim(),
      city: parts[2].trim(),
      state: parts[3].toUpperCase(),
      zip: parts[4],
    };
    return valid(a) ? a : null;
  }
  return {
    states,
    streetNumber,
    valid,
    same,
    display,
    normalize,
    postal,
    location,
    rangeBucket,
    rangeMatches,
    exact,
    pasted,
  };
})();
if (typeof module !== "undefined") module.exports = EventAddress;
