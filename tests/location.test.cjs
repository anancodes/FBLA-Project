const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ctx = vm.createContext({});
for (const name of ["shift-time.js", "utils.js", "zipdata.js", "geo.js"])
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../volunteerhub-web/vh-web/js", name), "utf8"), ctx);
const run = expression => vm.runInContext(expression, ctx);

test("ZIP lookup keeps leading zeros and validates known ZIP codes", () => {
  assert.equal(run("userLocation({zip:'02108'}).zip"), "02108");
  assert.equal(run("zipError('02108')"), "");
  assert.match(run("zipError('Boston')"), /5-digit/);
  assert.match(run("zipError('00000')"), /find ZIP/);
});
test("ZIP takes precedence over legacy city data without guessing missing ZIPs", () => {
  assert.equal(run("userLocation({location:{city:'Boston',st:'MA'}})"), null);
  assert.equal(run("userLocation({zip:'20018',location:{city:'Boston',st:'MA'}}).zip"), "20018");
  assert.equal(run("userLocation({})"), null);
});
test("distance uses ZIP centers", () => {
  assert.equal(run("distanceMiles(lookupZip('20018'),lookupZip('20018'))"), 0);
  assert.ok(run("distanceMiles(lookupZip('02108'),lookupZip('20018'))") > 0);
});

test("Chicago service dates and calendar instants match across devices and daylight saving", () => {
  assert.equal(run('serviceTime(Date.parse("2027-01-01T02:30:00Z"))'), "2026-12-31T20:30");
  assert.equal(run('shiftInstant("2026-07-02","09:00")'), Date.parse("2026-07-02T14:00:00Z"));
  assert.equal(run('shiftInstant("2026-12-02","09:00")'), Date.parse("2026-12-02T15:00:00Z"));
});

test("US address suggestions require a complete address and bind the point to its organizer and address", () => {
  const { parseSuggestions, receipt, verifiedPoint } = require("../functions/address-lookup");
  const properties = {
    countrycode: "US",
    housenumber: "1200",
    street: "Main Street",
    city: "Boston",
    state: "Massachusetts",
    postcode: "02108",
  };
  const geometry = { type: "Point", coordinates: [-71.06, 42.36] };
  const rows = parseSuggestions({
    features: [
      { properties, geometry },
      { properties: { ...properties, countrycode: "CA" }, geometry },
      { properties: { ...properties, housenumber: "" }, geometry },
      { properties, geometry },
    ],
  });
  assert.equal(rows.length, 1);
  const noise = Array.from({ length: 6 }, (_, i) => ({
    properties: { ...properties, street: "Lane " + i },
    geometry,
  }));
  const filtered = parseSuggestions(
    {
      features: [
        ...noise,
        { properties: { ...properties, housenumber: "1201" }, geometry },
        { properties, geometry },
      ],
    },
    "1200 Main St"
  );
  assert.equal(filtered.length, 5);
  assert.deepEqual(filtered[0], rows[0]);
  const { address, point } = rows[0];
  assert.deepEqual(address, { street: "1200 Main Street", city: "Boston", state: "MA", zip: "02108" });
  const secret = "synthetic-test-key",
    proof = receipt(secret, "owner", rows[0], 100);
  assert.deepEqual(verifiedPoint(secret, "owner", address, proof, 101), point);
  assert.equal(verifiedPoint(secret, "owner", { ...address, zip: "02109" }, proof, 101), null);
  assert.equal(verifiedPoint(secret, "other", address, proof, 101), null);
  assert.equal(verifiedPoint(secret, "owner", address, proof, 86400100), null);
});

test("only complete unambiguous streets auto-fill, with ZIP and state disambiguation", () => {
  const A = require("../volunteerhub-web/vh-web/js/event-address");
  const katy = { address: { street: "20700 Kingsland Boulevard", city: "Katy", state: "TX", zip: "77450" } };
  const other = { address: { ...katy.address, city: "Houston", zip: "77003" } };
  assert.equal(A.exact("20700 Kingsland Blvd.", [katy]), katy);
  assert.equal(A.exact("20700 Kingsland", [katy]), null);
  assert.equal(A.exact("20700 Kingsland Blvd", [katy, other]), null);
  assert.equal(A.exact("20700 Kingsland Blvd, Katy, TX 77450", [katy, other]), katy);
  assert.equal(A.exact("20700 Kingsland Blvd 77003", [katy, other]), other);
  assert.equal(A.exact("20700 Kingsland Blvd, Boston, MA", [katy]), null);
  assert.deepEqual(A.pasted("110 Main St, Boston, MA 02108"), {
    street: "110 Main St",
    city: "Boston",
    state: "MA",
    zip: "02108",
  });
  assert.equal(A.pasted("Main St, Boston, MA 02108"), null);
});

test("demo map results are public coordinates only, independently capped and never signed", async () => {
  const { addressSuggestions, verifiedPoint } = require("../functions/address-lookup");
  const counts = new Map();
  const db = {
    doc: key => key,
    runTransaction: fn =>
      fn({
        get: async key => ({ get: field => counts.get(key)?.[field] }),
        set: (key, data) => counts.set(key, data),
      }),
  };
  const data = {
    db,
    query: "20700 Kingsland Blvd",
    day: () => "2027-01-01",
    check: (ok, msg) => assert.ok(ok, msg),
    actor: null,
    fetcher: async url => {
      assert.equal(url.hostname, "photon.komoot.io");
      assert.equal(url.searchParams.get("q"), "20700 Kingsland Blvd");
      return {
        ok: true,
        json: async () => ({
          features: [
            {
              properties: {
                countrycode: "us",
                housenumber: "20700",
                street: "Kingsland Boulevard",
                city: "Katy",
                state: "Texas",
                postcode: "77450",
              },
              geometry: { type: "Point", coordinates: [-95.7, 29.7] },
            },
          ],
        }),
      };
    },
  };
  const [demo] = await addressSuggestions(data);
  assert.deepEqual(Object.keys(demo).sort(), ["address", "point"]);
  assert.equal(counts.get("dailyUsage/demoAddresses").count, 1);
  assert.equal(counts.has("dailyUsage/addressSuggestions"), false);
  const [signed] = await addressSuggestions({ ...data, actor: { id: "test-user" }, secret: "test-secret" });
  assert.deepEqual(verifiedPoint("test-secret", "test-user", demo.address, signed.proof), demo.point);
  counts.set("dailyUsage/demoAddresses", { day: data.day(), count: 30 });
  await assert.rejects(addressSuggestions({ ...data, query: "123 Something Else" }), /beta limit/);
});

test("street suffixes, punctuation and directionals produce consistent search terms", () => {
  const A = require("../volunteerhub-web/vh-web/js/event-address");
  for (const [short, long] of [
    ["St.", "Street"],
    ["Blvd", "Boulevard"],
    ["Rd", "Road"],
    ["Av", "Avenue"],
    ["Dr", "Drive"],
    ["Ct", "Court"],
    ["Pkwy", "Parkway"],
    ["Trl", "Trail"],
    ["Ln", "Lane"],
    ["Cir", "Circle"],
    ["Pl", "Place"],
  ]) {
    const street = "1000 Example ";
    assert.equal(A.normalize(street + short), A.normalize(street + long));
    assert.equal(A.postal(street + short), A.postal(street + long));
  }
  assert.equal(A.postal("24033 Cinco Ranch Boulevard"), "24033 CINCO RANCH BLVD");
  assert.equal(A.postal("123 Main Street Northwest"), "123 MAIN ST NW");
  assert.equal(A.postal("123 N Main Street"), A.postal("123 North Main St."));
});

test("regional ZIP lookup respects block ranges, side of street and supplied locality", () => {
  const A = require("../volunteerhub-web/vh-web/js/event-address");
  const places = zip => run("lookupZip('" + zip + "')");
  for (const [street, zip] of [
    ["24033 Cinco Ranch Blvd", "77494"],
    ["24033 Cinco Ranch Boulevard", "77494"],
    ["20700 Kingsland Blvd", "77450"],
    ["6301 South Stadium Lane", "77494"],
    ["2225 Porter Road", "77493"],
  ]) {
    const data = require("../volunteerhub-web/vh-web/js/streets/" + A.rangeBucket(street) + ".json");
    const matches = A.rangeMatches(street, data, places);
    assert.equal(A.exact(street, matches)?.address.zip, zip, street);
    assert.equal(matches[0].point, undefined);
  }
  const segments = {
    "Example St": [
      ["77494", 201, 299],
      ["77450", 200, 298],
    ],
  };
  const check = q => A.rangeMatches(q, segments, places).map(m => m.address.zip);
  assert.deepEqual(check("201 Example Street"), ["77494"]);
  assert.deepEqual(check("202 Example St"), ["77450"]);
  assert.deepEqual(check("302 Example St"), []);
  assert.deepEqual(check("201 Example St, Boston MA"), []);
  assert.deepEqual(check("201 Example St 77450"), []);
});

test("Census range lookup recovers a missing building without substituting a nearby school", async () => {
  const { addressSuggestions, verifiedPoint, parseCensus } = require("../functions/address-lookup");
  const match = {
    matchedAddress: "24033 CINCO RANCH BLVD, KATY, TX, 77494",
    coordinates: { x: -95.780295, y: 29.740389 },
    addressComponents: { city: "KATY", state: "TX", zip: "77494" },
  };
  const census = { result: { addressMatches: [match] } };
  const query = "24033 Cinco Ranch Boulevard";
  const requests = [];
  const fetcher = async url => {
    requests.push(url.hostname);
    if (url.hostname === "photon.komoot.io")
      return {
        ok: true,
        json: async () => ({
          features: [
            {
              properties: {
                housenumber: "23440",
                street: "Cinco Ranch Boulevard",
                city: "Katy",
                state: "Texas",
                postcode: "77494",
                countrycode: "US",
              },
              geometry: { type: "Point", coordinates: [-95.7, 29.7] },
            },
          ],
        }),
      };
    assert.equal(url.searchParams.get("address"), "24033 CINCO RANCH BLVD");
    return { ok: true, json: async () => census };
  };
  const db = {
    doc: k => k,
    runTransaction: cb => cb({ get: async () => ({ get: () => undefined }), set: () => {} }),
  };
  const options = {
    db,
    query,
    secret: "test-secret",
    day: () => "2026-01-01",
    check: assert.ok,
    actor: { id: "officer" },
    fetcher,
  };
  const [row] = await addressSuggestions(options);
  assert.deepEqual(requests, ["photon.komoot.io", "geocoding.geo.census.gov"]);
  assert.deepEqual(row.address, {
    street: "24033 Cinco Ranch Blvd",
    city: "Katy",
    state: "TX",
    zip: "77494",
  });
  assert.equal(row.range, true);
  assert.deepEqual(verifiedPoint(options.secret, "officer", row.address, row.proof), {
    lon: match.coordinates.x,
    lat: match.coordinates.y,
  });
  assert.deepEqual(parseCensus(census, "24035 Cinco Ranch Blvd"), []);
  assert.deepEqual(parseCensus(census, "24033 Cinco Ranch Blvd 77450"), []);
  assert.deepEqual(parseCensus(census, "24033 Wrong Street"), []);
  const [demo] = await addressSuggestions({ ...options, query: "24033 Cinco Ranch Blvd.", actor: null });
  assert.equal(demo.proof, undefined);
  assert.equal(requests.length, 2);
});
