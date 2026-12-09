#!/usr/bin/env node
// Fetch the last 24 h of station data from the Ulaanbaatar open data portal and write
// data/latest.json. Used by .github/workflows/update-data.yml (once a day) and runnable by hand:
//   node scripts/fetch_data.mjs [--out data/latest.json]
// The portal syncs once a day (~00:01 UB time); the full file is ~50 MB, so we request one
// hour at a time with the measured_at filter (~13 KB each). See docs/DATA_SOURCES.md.

import { writeFileSync } from "node:fs";
import { PORTAL_BASE, PORTAL_DATASET_ID, WINDOW_HOURS, PORTAL_TZ_OFFSET_HOURS } from "../src/config.js";
import { buildLatest } from "../src/data.js";

const HOUR_MS = 3600e3;
const MAX_LOOKBACK_HOURS = 12; // how far back to search for the newest non-empty hour
const out = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : "data/latest.json";

async function getJson(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return await res.json();
    } catch (e) {
      // Node's fetch hides the network reason in e.cause (e.g. ECONNREFUSED, UND_ERR_CONNECT_TIMEOUT).
      const cause = e.cause ? ` (${e.cause.code ?? e.cause.name}: ${e.cause.message})` : "";
      if (i >= tries) throw new Error(`${url}: ${e.message}${cause}`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

// epoch ms -> "YYYY/MM/DD HH:00" in portal (UB) time
function portalHour(ms) {
  const d = new Date(ms + PORTAL_TZ_OFFSET_HOURS * HOUR_MS);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:00`;
}

const hourUrl = (ms) =>
  `${PORTAL_BASE}/file/${PORTAL_DATASET_ID}?fileType=json&section=1&measured_at=${encodeURIComponent(portalHour(ms))}`;

async function main() {
  const meta = await getJson(`${PORTAL_BASE}/dataset-file/${PORTAL_DATASET_ID}`);
  const synced = meta?.result?.last_synced_at ?? null;
  const status = meta?.result?.last_sync_status ?? null;
  console.log(`portal last_synced_at=${synced} status=${status}`);

  // Start at the sync time (or now), floored to the hour, and step back to the newest hour with rows.
  let end = Math.floor((synced ? Date.parse(synced) : Date.now()) / HOUR_MS) * HOUR_MS;
  let newest = null;
  for (let k = 0; k <= MAX_LOOKBACK_HOURS; k++) {
    const rows = await getJson(hourUrl(end - k * HOUR_MS));
    if (Array.isArray(rows) && rows.length) {
      newest = { t: end - k * HOUR_MS, rows };
      break;
    }
  }
  if (!newest) throw new Error(`no rows in the last ${MAX_LOOKBACK_HOURS} h before ${portalHour(end)}`);
  console.log(`newest hour ${portalHour(newest.t)} (${newest.rows.length} rows)`);

  const all = [...newest.rows];
  for (let h = 1; h < WINDOW_HOURS; h++) {
    const rows = await getJson(hourUrl(newest.t - h * HOUR_MS));
    if (Array.isArray(rows)) all.push(...rows);
  }

  const latest = buildLatest(all, { portalLastSyncedAt: synced });
  if (!latest.city.used) throw new Error("no usable Ulaanbaatar station; keeping the previous latest.json");

  writeFileSync(out, JSON.stringify(latest, null, 2) + "\n");
  console.log(
    `wrote ${out}: window ${latest.window.start} .. ${latest.window.end}, ` +
      `city ${latest.city.pm25} µg/m³, stations ${latest.city.used}/${latest.city.total}, rows ${all.length}`,
  );
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
