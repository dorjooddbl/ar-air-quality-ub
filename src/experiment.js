// Experiment mode (?g=num|idx|ar&scenario=default).
// Pure helpers only (tested in tests/experiment.test.mjs); the DOM flow lives in app.js.
// Rules (CLAUDE.md): no API calls, user choices for district/setting disabled, identical
// scenario and duration for every group, mask information identical in content across groups.

import { ENABLE_IDX } from "./config.js";

export const GROUPS = ["num", "idx", "ar"];
export const SETTINGS_ALLOWED = ["outdoor", "indoor_apt", "indoor_ger"];

/**
 * Parse experiment params. Returns null when not in experiment mode,
 * { error } for invalid params, or { group, scenario }.
 */
export function parseExperiment(search, { enableIdx = ENABLE_IDX } = {}) {
  const p = new URLSearchParams(search);
  if (!p.has("g")) return null;
  const group = p.get("g");
  const allowed = enableIdx ? GROUPS : GROUPS.filter((g) => g !== "idx");
  if (!allowed.includes(group)) return { error: `unknown group: ${group}` };
  const scenario = p.get("scenario") || "default";
  if (!/^[a-z0-9_-]{1,40}$/.test(scenario)) return { error: `bad scenario name: ${scenario}` };
  return { group, scenario };
}

/** Validate a replay scenario object; returns it normalized or throws. */
export function validateScenario(s) {
  if (!s || typeof s !== "object") throw new Error("scenario is not an object");
  if (typeof s.district !== "string" || !s.district) throw new Error("scenario.district missing");
  if (!SETTINGS_ALLOWED.includes(s.setting)) throw new Error(`scenario.setting invalid: ${s.setting}`);
  const v = s.pm25_ugm3;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 1000) {
    throw new Error(`scenario.pm25_ugm3 invalid: ${v}`);
  }
  return { district: s.district, setting: s.setting, pm25_ugm3: v };
}

/** Load data/replay/<name>.json (a local file, not an API). */
export async function loadScenario(name, { fetchFn = globalThis.fetch, base = "./data/replay/" } = {}) {
  const res = await fetchFn(`${base}${name}.json`, { cache: "no-cache" });
  if (!res.ok) throw new Error(`scenario ${name}: ${res.status}`);
  return validateScenario(await res.json());
}

/**
 * Survey URL with the group attached.
 * FORM_URL may contain {group} and {scenario} placeholders (e.g. a Google Forms prefill link
 * "...viewform?usp=pp_url&entry.123={group}"). Without placeholders, g and scenario are
 * appended as query parameters. Returns "" if no form is configured.
 */
export function buildFormUrl(formUrl, { group, scenario }) {
  if (!formUrl) return "";
  if (formUrl.includes("{group}") || formUrl.includes("{scenario}")) {
    return formUrl
      .replaceAll("{group}", encodeURIComponent(group))
      .replaceAll("{scenario}", encodeURIComponent(scenario));
  }
  const u = new URL(formUrl);
  u.searchParams.set("g", group);
  u.searchParams.set("scenario", scenario);
  return u.toString();
}

export function formatCountdown(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
