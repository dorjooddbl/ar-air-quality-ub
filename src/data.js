// Data loading and aggregation.
// Pure functions (parse, summarize, aggregate) are tested in tests/data.test.mjs.
// Network functions (load*) run in the browser and in scripts/fetch_data.mjs.

import {
  PORTAL_KEYS,
  PORTAL_TZ_OFFSET_HOURS,
  PM25_MIN_EXCLUSIVE,
  PM25_MAX,
  WINDOW_HOURS,
  MIN_VALID_HOURS,
  STALE_HOURS,
  LATEST_JSON_URL,
  OPEN_METEO_URL,
} from "./config.js";
import { DISTRICTS, STATION_DISTRICT, districtOf } from "./districts.js";

const HOUR_MS = 3600 * 1000;

// ---------------------------------------------------------------- parsing

/** "2026/12/09 00:00" (UB local) -> epoch ms. Returns NaN if malformed. */
export function parsePortalTime(s, tzOffsetHours = PORTAL_TZ_OFFSET_HOURS) {
  const m = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})$/.exec(String(s ?? "").trim());
  if (!m) return NaN;
  const [, y, mo, d, h, mi] = m.map(Number);
  return Date.UTC(y, mo - 1, d, h - tzOffsetHours, mi);
}

/** epoch ms -> "2026-12-09T00:00+08:00" */
export function formatLocal(ms, tzOffsetHours = PORTAL_TZ_OFFSET_HOURS) {
  const d = new Date(ms + tzOffsetHours * HOUR_MS);
  const p = (n) => String(n).padStart(2, "0");
  const sign = tzOffsetHours >= 0 ? "+" : "-";
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}` +
    `T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}${sign}${p(Math.abs(tzOffsetHours))}:00`
  );
}

export function isValidPm25(v) {
  return typeof v === "number" && Number.isFinite(v) && v > PM25_MIN_EXCLUSIVE && v <= PM25_MAX;
}

/** Portal rows (Mongolian keys) -> normalized records. Rows with bad timestamps are dropped. */
export function parsePortalRows(rows) {
  const out = [];
  for (const r of rows ?? []) {
    const t = parsePortalTime(r[PORTAL_KEYS.time]);
    if (Number.isNaN(t)) continue;
    out.push({
      code: String(r[PORTAL_KEYS.code]),
      name: r[PORTAL_KEYS.name],
      t,
      pm25: r[PORTAL_KEYS.pm25] ?? null,
      pm25_24h_portal: r[PORTAL_KEYS.pm25_24h] ?? null,
    });
  }
  return out;
}

// ---------------------------------------------------------------- statistics

export function mean(xs) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// ---------------------------------------------------------------- per station

/**
 * 24-h summary per Ulaanbaatar station (D8, D10).
 * Window: (refTime - 24 h, refTime], refTime = newest timestamp among UB records unless given.
 * Returns { refTime, windowStart, stations: [...] }.
 */
export function summarizeStations(records, opts = {}) {
  const {
    refTime: refGiven,
    windowHours = WINDOW_HOURS,
    minValidHours = MIN_VALID_HOURS,
    staleHours = STALE_HOURS,
  } = opts;

  const ub = records.filter((r) => districtOf(r.code));
  const refTime = refGiven ?? (ub.length ? Math.max(...ub.map((r) => r.t)) : null);
  if (refTime == null) return { refTime: null, windowStart: null, stations: [] };
  const windowStart = refTime - windowHours * HOUR_MS;

  const byCode = new Map();
  for (const r of ub) {
    if (r.t <= windowStart || r.t > refTime) continue;
    if (!byCode.has(r.code)) byCode.set(r.code, []);
    byCode.get(r.code).push(r);
  }

  // Every mapped station counts in `total`, even if it sent nothing in the window.
  const allCodes = new Set([...Object.keys(STATION_DISTRICT), ...ub.map((r) => r.code)]);
  const stations = [];
  for (const code of [...allCodes].sort()) {
    const rows = (byCode.get(code) ?? []).sort((a, b) => a.t - b.t);
    // One value per hour: if duplicated, keep the last row.
    const perHour = new Map(rows.map((r) => [r.t, r]));
    const valid = [...perHour.values()].filter((r) => isValidPm25(r.pm25));
    const values = valid.map((r) => r.pm25);
    const lastValid = valid.length ? valid[valid.length - 1].t : null;
    const last = rows.length ? rows[rows.length - 1] : null;
    const name = last?.name ?? ub.find((r) => r.code === code)?.name ?? null; // null if never seen

    let reason = null;
    if (!values.length) reason = "no_valid_values";
    else if (values.length < minValidHours) reason = "too_few_hours";
    else if (refTime - lastValid > staleHours * HOUR_MS) reason = "stale";

    stations.push({
      code,
      name,
      district: districtOf(code),
      mean: round1(mean(values)),
      median: round1(median(values)),
      n_valid: values.length,
      n_rows: perHour.size,
      last_valid_time: lastValid == null ? null : formatLocal(lastValid),
      portal_pm25_24h: last?.pm25_24h_portal ?? null,
      used: reason === null,
      reason,
    });
  }
  return { refTime, windowStart, stations };
}

// ---------------------------------------------------------------- per district

/**
 * District values from station summaries.
 * District pm25 = mean of used station means; no used station -> city value, fallback=true.
 */
export function aggregateDistricts(stations) {
  const used = stations.filter((s) => s.used);
  const city = {
    pm25: round1(mean(used.map((s) => s.mean))),
    median: round1(median(used.map((s) => s.mean))),
    used: used.length,
    total: stations.length,
  };

  const districts = {};
  for (const d of DISTRICTS) {
    const all = stations.filter((s) => s.district === d);
    const ok = all.filter((s) => s.used);
    if (ok.length) {
      districts[d] = {
        pm25: round1(mean(ok.map((s) => s.mean))),
        median: round1(median(ok.map((s) => s.mean))),
        used: ok.length,
        total: all.length,
        fallback: false,
      };
    } else {
      districts[d] = {
        pm25: city.pm25,
        median: city.median,
        used: 0,
        total: all.length,
        fallback: true, // UI: "станцын хүчинтэй утга алга, хотын дундаж"
      };
    }
  }
  return { city, districts };
}

/** Full pipeline from raw portal rows to the latest.json shape. */
export function buildLatest(rows, { portalLastSyncedAt = null, generatedAt = Date.now() } = {}) {
  const records = parsePortalRows(rows);
  const { refTime, windowStart, stations } = summarizeStations(records);
  const { city, districts } = aggregateDistricts(stations);
  return {
    source: "portal",
    unit: "µg/m³",
    generated_at: new Date(generatedAt).toISOString(),
    portal_last_synced_at: portalLastSyncedAt,
    window: {
      start: windowStart == null ? null : formatLocal(windowStart),
      end: refTime == null ? null : formatLocal(refTime),
      hours: WINDOW_HOURS,
    },
    city,
    districts,
    stations,
  };
}

// ---------------------------------------------------------------- Open-Meteo fallback

/**
 * Open-Meteo response -> latest.json-like object with one city value for all districts.
 * Mean of the last 24 hourly values at or before `now`.
 */
export function fromOpenMeteo(json, now = Date.now()) {
  const times = json?.hourly?.time ?? [];
  const vals = json?.hourly?.pm2_5 ?? [];
  const offset = (json?.utc_offset_seconds ?? 0) * 1000;
  const pts = [];
  for (let i = 0; i < times.length; i++) {
    const t = Date.parse(times[i] + "Z") - offset; // times are local, no zone
    if (t <= now && isValidPm25(vals[i])) pts.push({ t, v: vals[i] });
  }
  const last = pts.slice(-WINDOW_HOURS);
  const pm25 = round1(mean(last.map((p) => p.v)));
  const districts = {};
  for (const d of DISTRICTS) {
    districts[d] = { pm25, median: null, used: 0, total: 0, fallback: true };
  }
  return {
    source: "model", // UI: "загварын тооцоо (CAMS)"
    unit: "µg/m³",
    generated_at: new Date(now).toISOString(),
    portal_last_synced_at: null,
    window: {
      start: last.length ? formatLocal(last[0].t) : null,
      end: last.length ? formatLocal(last[last.length - 1].t) : null,
      hours: last.length,
    },
    city: { pm25, median: null, used: 0, total: 0 },
    districts,
    stations: [],
  };
}

// ---------------------------------------------------------------- network

/**
 * Load data for demo mode: data/latest.json, else Open-Meteo.
 * Never called in experiment mode (?g=), see experiment.js.
 */
export async function loadData({ fetchFn = globalThis.fetch, now = Date.now() } = {}) {
  try {
    const res = await fetchFn(LATEST_JSON_URL, { cache: "no-cache" });
    if (!res.ok) throw new Error(`latest.json ${res.status}`);
    const json = await res.json();
    if (json?.city?.pm25 == null) throw new Error("latest.json has no city value");
    return json;
  } catch (e) {
    console.warn("[data] latest.json unavailable, using Open-Meteo:", e.message);
  }
  const res = await fetchFn(OPEN_METEO_URL);
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  return fromOpenMeteo(await res.json(), now);
}
