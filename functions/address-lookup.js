"use strict";
const { createHmac, timingSafeEqual } = require("node:crypto");
const Address = require("../volunteerhub-web/vh-web/js/event-address");

const provider = "https://photon.komoot.io/api/";
const regions = new Map(Object.entries(Address.states).map(([code, name]) => [name.toLowerCase(), code]));
const cache = new Map();

function parseSuggestions(data, query = "") {
  const number = query.split(/\s+/)[0].toLowerCase();
  const unique = new Map();
  for (const feature of (data?.features || []).slice(0, 12)) {
    const p = feature.properties;
    if (
      p?.countrycode?.toUpperCase() !== "US" ||
      !p.housenumber ||
      !p.street ||
      feature.geometry?.type !== "Point"
    )
      continue;
    if (number && String(p.housenumber).toLowerCase() !== number) continue;
    const [lon, lat] = feature.geometry.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const address = {
      street: `${p.housenumber} ${p.street}`.trim(),
      city: (p.city || p.town || p.village || p.locality || "").trim(),
      state: regions.get(p.state?.toLowerCase()) || p.state,
      zip: p.postcode?.match(/^\d{5}/)?.[0],
    };
    if (Address.valid(address)) unique.set(Address.display(address), { address, point: { lat, lon } });
  }
  // Keep exact streets ahead of fuzzy matches before limiting what the user sees.
  const rows = [...unique.values()];
  const score = row => (Address.exact(query, [row]) ? 1 : 0);
  return rows.sort((a, b) => score(b) - score(a)).slice(0, 5);
}

const census = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";
function title(text) {
  return text.toLowerCase().replace(/\b[a-z]/g, ch => ch.toUpperCase());
}
function parseCensus(data, query) {
  const matches = new Map();
  const number = query.split(/\s+/)[0];
  for (const item of (data?.result?.addressMatches || []).slice(0, 12)) {
    const c = item?.addressComponents,
      p = item?.coordinates;
    if (
      !c ||
      !p ||
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      Math.abs(p.x) > 180 ||
      Math.abs(p.y) > 90
    )
      continue;
    const reported = item.matchedAddress?.split(",")[0]?.trim();
    if (!reported || reported.split(/\s+/)[0].toUpperCase() !== number.toUpperCase() || !c.city) continue;
    const address = {
      street: title(reported).replace(/\b(Nw|Ne|Sw|Se|Us|Fm)\b/g, s => s.toUpperCase()),
      city: title(c.city),
      state: c.state,
      zip: c.zip,
    };
    if (!Address.valid(address)) continue;
    const row = { address, point: { lat: p.y, lon: p.x }, range: true };
    // A street-range match is approximate. Do not accept a replacement number or
    // a different street, even if the geocoder presents it as a single result.
    if (
      Address.exact(query, [row]) ||
      Address.normalize(address.street).startsWith(Address.normalize(query) + " ")
    ) {
      matches.set(Address.normalize(Address.display(address)), row);
    }
  }
  return [...matches.values()].slice(0, 5);
}

async function lookup(query, fetcher) {
  const get = async (base, params) => {
    const url = new URL(base);
    url.search = new URLSearchParams(params);
    const result = await fetcher(url, { signal: AbortSignal.timeout(2800), redirect: "error" });
    if (!result.ok) throw Error("Address provider unavailable");
    return result.json();
  };
  // Prefer a mapped house. If the building is missing, try the Census Bureau's
  // nationwide street ranges using standardized postal suffixes.
  let map,
    rows = [];
  try {
    map = await get(provider, { q: query, countrycode: "US", layer: "house", limit: "12", lang: "en" });
    rows = parseSuggestions(map, query).filter(
      ({ address }) =>
        Address.normalize(address.street).startsWith(Address.normalize(query)) ||
        Address.exact(query, [{ address }])
    );
    if (rows.some(row => Address.exact(query, [row]))) return rows;
  } catch {
    map = null;
  }
  try {
    const result = await get(census, {
      address: Address.postal(query),
      benchmark: "Public_AR_Current",
      format: "json",
    });
    const ranges = parseCensus(result, query);
    if (ranges.length) return ranges;
    // Census often requires a ZIP for non-unique US road names. A ZIP hint
    // from the same street may narrow the lookup, never supply an address by itself.
    const zips = new Set();
    for (const { properties: p } of (map?.features || []).slice(0, 12)) {
      if (
        p?.countrycode?.toUpperCase() === "US" &&
        p.street &&
        /^\d{5}$/.test(p.postcode) &&
        Address.normalize(query) === Address.normalize(query.split(" ")[0] + " " + p.street)
      )
        zips.add(p.postcode);
    }
    if (zips.size === 1 && !rows.length) {
      const retry = await get(census, {
        address: Address.postal(query) + " " + [...zips][0],
        benchmark: "Public_AR_Current",
        format: "json",
      });
      return parseCensus(retry, query);
    }
    return rows;
  } catch (error) {
    if (!rows.length) throw error;
    return rows;
  }
}

const sign = (secret, payload) =>
  createHmac("sha256", secret)
    .update("event-address:" + payload)
    .digest();
function receipt(secret, uid, row, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ uid, expires: now + 86400000, ...row })).toString("base64url");
  return payload + "." + sign(secret, payload).toString("base64url");
}
function verifiedPoint(secret, uid, address, proof, now = Date.now()) {
  try {
    const [payload, encoded] = proof.split(".");
    const mac = Buffer.from(encoded, "base64url");
    if (mac.length !== 32 || !timingSafeEqual(mac, sign(secret, payload))) return null;
    const row = JSON.parse(Buffer.from(payload, "base64url"));
    return row.uid === uid && row.expires > now && Address.same(row.address, address) ? row.point : null;
  } catch {
    return null;
  }
}

async function addressSuggestions({ db, secret, actor, query, day, check, fetcher = fetch }) {
  const key = Address.postal(query);
  const now = Date.now();
  let rows = cache.get(key);
  if (!rows || rows.until <= now) {
    const counter = db.doc(actor ? "dailyUsage/addressSuggestions" : "dailyUsage/demoAddresses");
    const limit = actor ? 60 : 30;
    await db.runTransaction(async tx => {
      const snapshot = await tx.get(counter),
        date = day();
      const used = snapshot.get("day") === date ? snapshot.get("count") || 0 : 0;
      check(used < limit, "Address lookup has reached today’s beta limit. Enter the address manually.", 429);
      tx.set(counter, { day: date, count: used + 1 });
    });
    try {
      rows = { items: await lookup(query, fetcher), until: now + 3600000 };
    } catch {
      check(false, "Address suggestions are unavailable. Enter the street, city, state, and ZIP below.", 503);
    }
    if (cache.size >= 128) cache.delete(cache.keys().next().value);
    if (rows.items.length) cache.set(key, rows);
  }
  if (!actor) return rows.items;
  return rows.items.map(row => ({
    address: row.address,
    ...(row.range ? { range: true } : {}),
    proof: receipt(secret, actor.id, row, now),
  }));
}

module.exports = { addressSuggestions, parseSuggestions, parseCensus, receipt, verifiedPoint };
