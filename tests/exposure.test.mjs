import { test } from "node:test";
import assert from "node:assert/strict";
import { effectivePm25, maskFactor, purifierFactor, settingFactor, aqiFromPm25 } from "../src/exposure.js";
import { INDOOR_APT, MASK_N95, MASK_BASIC, PURIFIER } from "../src/config.js";
import { visualFor, blendVisual } from "../src/visual.js";

test("setting factors", () => {
  assert.equal(settingFactor("outdoor"), 1);
  assert.equal(settingFactor("indoor_apt"), INDOOR_APT);
  assert.throws(() => settingFactor("car"));
});

test("mask only outdoors, purifier only indoors", () => {
  assert.equal(maskFactor("n95", "outdoor"), 1 - MASK_N95);
  assert.equal(maskFactor("n95", "indoor_apt"), 1);
  assert.equal(purifierFactor(true, "outdoor"), 1);
  assert.equal(purifierFactor(true, "indoor_apt"), 1 - PURIFIER);
});

test("effectivePm25 formula", () => {
  const r = effectivePm25({ districtPm25: 150, setting: "outdoor", mask: "basic" });
  assert.equal(r.value, Math.round(150 * (1 - MASK_BASIC) * 10) / 10);
  const r2 = effectivePm25({ districtPm25: 150, setting: "indoor_apt", mask: "n95", purifier: true });
  assert.equal(r2.value, Math.round(150 * INDOOR_APT * (1 - PURIFIER) * 10) / 10);
  assert.equal(effectivePm25({ districtPm25: null }).value, null);
});

test("AQI 2024 breakpoints", () => {
  assert.deepEqual(
    [0, 9.0, 9.1, 35.4, 35.5, 55.5, 125.5, 225.5, 325.4].map((c) => aqiFromPm25(c).aqi),
    [0, 50, 51, 100, 101, 151, 201, 301, 500],
  );
  assert.equal(aqiFromPm25(9.09).aqi, 50); // truncated to 9.0
  assert.equal(aqiFromPm25(800).aqi, 500); // capped
  assert.equal(aqiFromPm25(150).key, "very_unhealthy");
  assert.equal(aqiFromPm25(-1), null);
});

test("visual: monotonic, mask visibly thins smoke", () => {
  const lo = visualFor(15);
  const hi = visualFor(150);
  assert.ok(hi.count > lo.count && hi.opacity > lo.opacity && hi.hazeAlpha > lo.hazeAlpha);
  const n95 = visualFor(effectivePm25({ districtPm25: 150, mask: "n95" }).value);
  assert.ok(n95.count < hi.count / 3, `count ${n95.count} vs ${hi.count}`);
  assert.equal(visualFor(null).count, 0);
  assert.equal(visualFor(10000).count, visualFor(300).count); // clamped
});

test("blendVisual interpolates", () => {
  const a = visualFor(150);
  const b = visualFor(15);
  const m = blendVisual(a, b, 0.5);
  assert.equal(m.count, Math.round((a.count + b.count) / 2));
  assert.deepEqual(blendVisual(a, b, 1), { ...b });
});
