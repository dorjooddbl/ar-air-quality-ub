// pm25 -> visual parameters for the AR scene.
// A threshold-based depiction driven by station averages, NOT a measurement from the camera
// (CLAUDE.md rule 4). Color and label come from the AQI category; density/size/opacity/haze
// grow continuously with pm25 so that the mask toggle visibly thins the smoke.

import { VISUAL } from "./config.js";
import { aqiFromPm25 } from "./exposure.js";

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const lerp = (a, b, t) => a * (1 - t) + b * t; // exact at t=0 and t=1

/**
 * @param {number|null} pm25 effective PM2.5, µg/m³
 * @returns {{count:number,size:number,opacity:number,color:string,hazeAlpha:number,label:string,aqi:number|null,key:string}}
 */
export function visualFor(pm25, cfg = VISUAL) {
  if (typeof pm25 !== "number" || !Number.isFinite(pm25) || pm25 < 0) {
    return {
      count: 0,
      size: cfg.SIZE_MIN,
      opacity: 0,
      color: "#888888",
      hazeAlpha: 0,
      label: "Мэдээлэл алга",
      aqi: null,
      key: "none",
    };
  }
  const t = clamp01(pm25 / cfg.PM_FULL);
  const tc = Math.pow(t, cfg.COUNT_GAMMA);
  const cat = aqiFromPm25(pm25);
  return {
    count: Math.round(lerp(cfg.MIN_COUNT, cfg.MAX_COUNT, tc)),
    size: lerp(cfg.SIZE_MIN, cfg.SIZE_MAX, t),
    opacity: lerp(cfg.OPACITY_MIN, cfg.OPACITY_MAX, t),
    color: cat.color,
    hazeAlpha: cfg.HAZE_MAX * Math.pow(t, cfg.HAZE_GAMMA),
    label: cat.label,
    aqi: cat.aqi,
    key: cat.key,
  };
}

/** Linear blend between two visual states (for animated mask transitions). t in [0,1]. */
export function blendVisual(a, b, t) {
  const k = clamp01(t);
  return {
    ...b,
    count: Math.round(lerp(a.count, b.count, k)),
    size: lerp(a.size, b.size, k),
    opacity: lerp(a.opacity, b.opacity, k),
    hazeAlpha: lerp(a.hazeAlpha, b.hazeAlpha, k),
  };
}
