// effective_pm25 and AQI category. Formula as in CLAUDE.md; constants in config.js.

import {
  INDOOR_APT,
  INDOOR_GER,
  MASK_BASIC,
  MASK_N95,
  PURIFIER,
  AQI_BREAKPOINTS,
} from "./config.js";

export const SETTINGS = ["outdoor", "indoor_apt", "indoor_ger"];
export const MASKS = ["none", "basic", "n95"];

export function settingFactor(setting) {
  switch (setting) {
    case "outdoor":
      return 1.0;
    case "indoor_apt":
      return INDOOR_APT;
    case "indoor_ger":
      return INDOOR_GER;
    default:
      throw new Error(`unknown setting: ${setting}`);
  }
}

/** Mask applies outdoors only. */
export function maskFactor(mask, setting) {
  if (setting !== "outdoor") return 1.0;
  switch (mask) {
    case "none":
    case undefined:
    case null:
      return 1.0;
    case "basic":
      return 1 - MASK_BASIC;
    case "n95":
      return 1 - MASK_N95;
    default:
      throw new Error(`unknown mask: ${mask}`);
  }
}

/** Purifier applies indoors only. */
export function purifierFactor(purifier, setting) {
  return purifier && setting !== "outdoor" ? 1 - PURIFIER : 1.0;
}

/**
 * effective_pm25 = district_pm25 × setting × mask × purifier
 * Returns { value, factors } or { value: null } if input is missing.
 */
export function effectivePm25({ districtPm25, setting = "outdoor", mask = "none", purifier = false }) {
  const f = {
    setting: settingFactor(setting),
    mask: maskFactor(mask, setting),
    purifier: purifierFactor(purifier, setting),
  };
  if (typeof districtPm25 !== "number" || !Number.isFinite(districtPm25)) {
    return { value: null, factors: f };
  }
  const v = districtPm25 * f.setting * f.mask * f.purifier;
  return { value: Math.round(v * 10) / 10, factors: f };
}

/**
 * US EPA AQI from a 24-h PM2.5 concentration (µg/m³), 2024 breakpoints (see config.js).
 * Concentration is truncated to 1 decimal. Above the top breakpoint the AQI is capped at 500.
 * Returns { aqi, key, label, color, index } or null for invalid input.
 */
export function aqiFromPm25(pm25) {
  if (typeof pm25 !== "number" || !Number.isFinite(pm25) || pm25 < 0) return null;
  const c = Math.floor(pm25 * 10) / 10;
  const top = AQI_BREAKPOINTS.length - 1;
  let i = AQI_BREAKPOINTS.findIndex((b) => c >= b.cLo && c <= b.cHi);
  if (i === -1) {
    // Gaps between breakpoints can't happen after truncation; only "above top" remains.
    i = top;
  }
  const b = AQI_BREAKPOINTS[i];
  const aqi =
    c > b.cHi
      ? b.iHi
      : Math.round(((b.iHi - b.iLo) / (b.cHi - b.cLo)) * (c - b.cLo) + b.iLo);
  return { aqi, key: b.key, label: b.label, color: b.color, index: i };
}
