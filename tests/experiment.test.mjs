import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseExperiment,
  validateScenario,
  loadScenario,
  buildFormUrl,
  formatCountdown,
} from "../src/experiment.js";

test("parseExperiment", () => {
  assert.equal(parseExperiment("?demo=1"), null);
  assert.deepEqual(parseExperiment("?g=ar&scenario=default"), { group: "ar", scenario: "default" });
  assert.deepEqual(parseExperiment("?g=num"), { group: "num", scenario: "default" });
  assert.ok(parseExperiment("?g=xyz").error);
  assert.ok(parseExperiment("?g=ar&scenario=../secret").error);
  assert.ok(parseExperiment("?g=idx", { enableIdx: false }).error);
  assert.deepEqual(parseExperiment("?g=idx", { enableIdx: true }), { group: "idx", scenario: "default" });
});

test("validateScenario", () => {
  assert.deepEqual(
    validateScenario({ district: "Сонгинохайрхан", setting: "outdoor", pm25_ugm3: 150, note: "x" }),
    { district: "Сонгинохайрхан", setting: "outdoor", pm25_ugm3: 150 },
  );
  assert.throws(() => validateScenario({ district: "A", setting: "car", pm25_ugm3: 1 }));
  assert.throws(() => validateScenario({ district: "A", setting: "outdoor", pm25_ugm3: 0 }));
  assert.throws(() => validateScenario({ setting: "outdoor", pm25_ugm3: 10 }));
});

test("data/replay/default.json is valid and matches CLAUDE.md", () => {
  const s = validateScenario(JSON.parse(readFileSync(new URL("../data/replay/default.json", import.meta.url))));
  assert.deepEqual(s, { district: "Сонгинохайрхан", setting: "outdoor", pm25_ugm3: 150 });
});

test("loadScenario reads only the local replay folder", async () => {
  let asked;
  const fetchFn = async (url) => {
    asked = url;
    return { ok: true, json: async () => ({ district: "Налайх", setting: "outdoor", pm25_ugm3: 80 }) };
  };
  const s = await loadScenario("default", { fetchFn });
  assert.equal(asked, "./data/replay/default.json");
  assert.equal(s.pm25_ugm3, 80);
});

test("buildFormUrl", () => {
  assert.equal(buildFormUrl("", { group: "ar", scenario: "default" }), "");
  assert.equal(
    buildFormUrl("https://docs.google.com/forms/d/e/X/viewform?usp=pp_url&entry.1={group}&entry.2={scenario}", {
      group: "idx",
      scenario: "default",
    }),
    "https://docs.google.com/forms/d/e/X/viewform?usp=pp_url&entry.1=idx&entry.2=default",
  );
  assert.equal(
    buildFormUrl("https://example.org/survey?lang=mn", { group: "num", scenario: "default" }),
    "https://example.org/survey?lang=mn&g=num&scenario=default",
  );
});

test("formatCountdown", () => {
  assert.equal(formatCountdown(45), "0:45");
  assert.equal(formatCountdown(44.2), "0:45");
  assert.equal(formatCountdown(61), "1:01");
  assert.equal(formatCountdown(-3), "0:00");
});
