import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePortalTime,
  formatLocal,
  isValidPm25,
  parsePortalRows,
  median,
  summarizeStations,
  aggregateDistricts,
  buildLatest,
  fromOpenMeteo,
  loadData,
} from "../src/data.js";
import { DISTRICTS, districtOf, districtsWithStations } from "../src/districts.js";

const K = {
  code: "Станцын код",
  name: "Станцын нэр",
  time: "Хэмжилт хийсэн хугацаа",
  pm25: "PM25 тоосонцор",
  pm25_24h: "PM25-ийн 24 цагийн дундаж",
};

// 24 hourly rows ending at 2026/12/09 00:00 for one station.
function hours(code, name, valueFn, { end = "2026/12/09 00:00", n = 24 } = {}) {
  const endMs = parsePortalTime(end);
  const rows = [];
  for (let i = n - 1; i >= 0; i--) {
    const t = endMs - i * 3600e3;
    const d = new Date(t + 8 * 3600e3);
    const p = (x) => String(x).padStart(2, "0");
    const s = `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:00`;
    rows.push({ [K.code]: code, [K.name]: name, [K.time]: s, [K.pm25]: valueFn(i), [K.pm25_24h]: 99 });
  }
  return rows;
}

test("parsePortalTime treats timestamps as UTC+8", () => {
  assert.equal(parsePortalTime("2026/12/09 00:00"), Date.UTC(2026, 11, 8, 16, 0));
  assert.ok(Number.isNaN(parsePortalTime("2026-12-09 00:00")));
  assert.ok(Number.isNaN(parsePortalTime(null)));
  assert.equal(formatLocal(Date.UTC(2026, 11, 8, 16, 0)), "2026-12-09T00:00+08:00");
});

test("isValidPm25 rejects null, <=0 and >1000", () => {
  assert.equal(isValidPm25(null), false);
  assert.equal(isValidPm25(0), false);
  assert.equal(isValidPm25(-3), false);
  assert.equal(isValidPm25(1000), true);
  assert.equal(isValidPm25(1000.1), false);
  assert.equal(isValidPm25(37.8), true);
  assert.equal(isValidPm25("37"), false);
});

test("median", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
});

test("districts: 22 mapped stations, Baganuur/Bagakhangai have none", () => {
  assert.equal(districtOf("12304"), "Баянзүрх");
  assert.equal(districtOf(12901), "Налайх");
  assert.equal(districtOf("11403"), null); // Erdenet, not UB
  assert.equal(DISTRICTS.length, 9);
  assert.deepEqual(
    DISTRICTS.filter((d) => !districtsWithStations().includes(d)),
    ["Багануур", "Багахангай"],
  );
});

test("summarizeStations: mean over valid hours, invalid values dropped", () => {
  const rows = [
    ...hours("12304", "Шархад", (i) => (i === 0 ? -1 : 10 + (i % 2) * 20)), // one invalid
    ...hours("11403", "Эрдэнэт-03", () => 500), // not UB, ignored
  ];
  const { stations, refTime } = summarizeStations(parsePortalRows(rows));
  assert.equal(refTime, parsePortalTime("2026/12/09 00:00"));
  assert.equal(stations.length, 22); // all mapped UB stations, Erdenet excluded
  assert.equal(stations.filter((x) => x.used).length, 1);
  assert.equal(stations.find((x) => x.code === "12901").reason, "no_valid_values");
  const s = stations.find((x) => x.code === "12304");
  assert.equal(s.n_valid, 23);
  assert.equal(s.used, true);
  // 23 values: i=1..23 -> odd i => 30 (12 of them), even i => 10 (11 of them)
  assert.equal(s.mean, Math.round(((12 * 30 + 11 * 10) / 23) * 10) / 10);
  assert.equal(s.median, 30);
  assert.equal(s.portal_pm25_24h, 99);
});

test("summarizeStations: too few hours, no values, stale", () => {
  const rows = [
    ...hours("12801", "Баруун 4 зам", () => 40), // reference station, full
    ...hours("12802", "MНTҮ-2", (i) => (i < 10 ? 50 : null)), // 10 valid
    ...hours("12301", "Бөхийн өргөө", () => null), // all null
    ...hours("12603", "Богд хааны ордон музей", () => 20, { end: "2026/12/08 20:00", n: 20 }), // last 4h missing
  ];
  const byCode = Object.fromEntries(
    summarizeStations(parsePortalRows(rows)).stations.map((s) => [s.code, s]),
  );
  assert.equal(byCode["12801"].used, true);
  assert.equal(byCode["12802"].reason, "too_few_hours");
  assert.equal(byCode["12301"].reason, "no_valid_values");
  assert.equal(byCode["12603"].n_valid, 20);
  assert.equal(byCode["12603"].reason, "stale");
});

test("summarizeStations: rows outside the 24 h window are ignored", () => {
  const rows = [
    ...hours("12801", "Баруун 4 зам", () => 40),
    ...hours("12801", "Баруун 4 зам", () => 900, { end: "2026/12/08 00:00" }), // previous day
  ];
  const s = summarizeStations(parsePortalRows(rows)).stations.find((x) => x.code === "12801");
  assert.equal(s.n_valid, 24);
  assert.equal(s.mean, 40);
});

test("aggregateDistricts: mean of station means, fallback to city", () => {
  const stations = [
    { code: "12801", district: "Баянгол", mean: 30, used: true },
    { code: "12802", district: "Баянгол", mean: 50, used: true },
    { code: "12803", district: "Баянгол", mean: 999, used: false },
    { code: "12901", district: "Налайх", mean: 100, used: true },
    { code: "12301", district: "Баянзүрх", mean: null, used: false },
  ];
  const { city, districts } = aggregateDistricts(stations);
  assert.deepEqual(districts["Баянгол"], { pm25: 40, median: 40, used: 2, total: 3, fallback: false });
  assert.equal(city.pm25, 60);
  assert.equal(city.used, 3);
  assert.equal(city.total, 5);
  assert.equal(districts["Баянзүрх"].fallback, true);
  assert.equal(districts["Баянзүрх"].pm25, 60);
  assert.equal(districts["Баянзүрх"].total, 1);
  assert.equal(districts["Багануур"].fallback, true);
  assert.equal(districts["Багануур"].total, 0);
});

test("buildLatest produces the latest.json shape", () => {
  const out = buildLatest(hours("12801", "Баруун 4 зам", () => 40), {
    portalLastSyncedAt: "2026-12-09T00:01:17+08:00",
    generatedAt: Date.UTC(2026, 11, 9, 0, 0),
  });
  assert.equal(out.source, "portal");
  assert.equal(out.window.end, "2026-12-09T00:00+08:00");
  assert.equal(out.window.start, "2026-12-08T00:00+08:00");
  assert.equal(out.districts["Баянгол"].pm25, 40);
  assert.equal(out.city.used, 1);
  assert.equal(out.city.total, 22);
  assert.deepEqual(
    [out.districts["Баянгол"].used, out.districts["Баянгол"].total],
    [1, 3],
  );
});

test("fromOpenMeteo: mean of last 24 hours up to now, marked as model", () => {
  const time = [];
  const pm2_5 = [];
  for (let h = 0; h < 48; h++) {
    const d = new Date(Date.UTC(2026, 11, 8, h));
    time.push(d.toISOString().slice(0, 16));
    pm2_5.push(h < 24 ? 10 : 1000); // second day is "future"
  }
  const json = { utc_offset_seconds: 28800, hourly: { time, pm2_5 } };
  const now = Date.UTC(2026, 11, 8, 23, 30) - 8 * 3600e3; // local 2026-12-08 23:30
  const out = fromOpenMeteo(json, now);
  assert.equal(out.source, "model");
  assert.equal(out.city.pm25, 10);
  assert.equal(out.window.hours, 24);
  assert.equal(out.districts["Хан-Уул"].fallback, true);
});

test("loadData falls back to Open-Meteo when latest.json fails", async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.includes("latest.json")) return { ok: false, status: 404 };
    return {
      ok: true,
      json: async () => ({ utc_offset_seconds: 0, hourly: { time: ["2026-12-08T00:00"], pm2_5: [55] } }),
    };
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const out = await loadData({ fetchFn, now: Date.UTC(2026, 11, 9) });
    assert.equal(out.source, "model");
    assert.equal(out.city.pm25, 55);
    assert.equal(calls.length, 2);
  } finally {
    console.warn = warn;
  }
});
