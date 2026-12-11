// Page glue for index.html: demo mode (real data, all choices) and experiment mode (?g=).

import { loadData } from "./data.js";
import { DISTRICTS } from "./districts.js";
import { effectivePm25, aqiFromPm25 } from "./exposure.js";
import { visualFor } from "./visual.js";
import { createScene, requestOrientationPermission, startCamera, stopCamera } from "./scene.js";
import { parseExperiment, loadScenario, buildFormUrl, formatCountdown } from "./experiment.js";
import { AQI_BREAKPOINTS, EXPOSURE_SECONDS, FORM_URL } from "./config.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DEBUG = params.has("debug");

// ---------------------------------------------------------------- shared UI helpers

// Same advice text for every group; depends only on the AQI category.
const ADVICE = {
  low: [
    "Ердийн үйл ажиллагаагаа хэвийн хийж болно.",
    "Хүүхэд, ахмад настан, жирэмсэн эх, амьсгал, зүрхний өвчтэй хүмүүс гадаа удаан хүчтэй ачаалал авахаа багасгаарай.",
  ],
  mid: [
    "Гадаа удаан байх, гүйх, хүчтэй дасгал хийхээ багасгаарай.",
    "Гадаа гарахдаа N95/KN95 маск зүүгээрэй. Хамрын хавчаарыг дарж, нүүрэндээ таг суулгана.",
    "Мэдрэг бүлгийн хүмүүс аль болох дотор байгаарай.",
  ],
  high: [
    "Гадуур явахаа аль болох багасгаарай.",
    "Гарах бол N95/KN95 маск зүүгээрэй. Энгийн маск, даавуун маск хамгаалалт багатай.",
    "Цонх, агааржуулалтын нүхээ хааж, боломжтой бол агаар цэвэршүүлэгч ажиллуулаарай.",
    "Мэдрэг бүлгийн хүмүүс гадаа гарахгүй байх нь зүйтэй.",
  ],
};

function adviceLevel(catKey) {
  return catKey === "good" || catKey === "moderate" ? "low" : catKey === "usg" ? "mid" : "high";
}

// Demo only: the single most important action, shown in the HUD (experiment mode never uses it).
const TOP_TIP = {
  low: "Агаар харьцангуй цэвэр. Ердийн үйл ажиллагаагаа хийж болно.",
  mid: "Гадаа гарахдаа N95/KN95 маск зүүгээрэй.",
  high: "Гадуур явахаа багасгаж, гарах бол N95/KN95 маск зүүгээрэй.",
};

// Demo only: alert when outdoor air (without protection) reaches "Эрүүл бус" (US EPA AQI > 150).
const ALERT_AQI = 150;

function renderAdvice(catKey) {
  const list = ADVICE[adviceLevel(catKey)];
  $("advice").replaceChildren(...list.map((t) => {
    const li = document.createElement("li");
    li.textContent = t;
    return li;
  }));
}

function fmtTime(s) {
  return s ? s.slice(0, 16).replace("T", " ") : "?";
}

function setupSegments(onChange) {
  document.querySelectorAll(".seg").forEach((seg) => {
    seg.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || b.disabled) return;
      seg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      onChange(seg.dataset.name, b.dataset.value);
    });
  });
}

function setupFold() {
  const panel = $("panel");
  const fold = $("fold");
  fold.addEventListener("click", () => {
    const collapsed = panel.classList.toggle("collapsed");
    fold.setAttribute("aria-expanded", String(!collapsed));
    fold.textContent = collapsed ? "Бүх сонголтыг харах" : "Сонголтуудыг хураах";
  });
}

function makeScene(extraStats = () => "") {
  return createScene({
    canvas: $("gl"),
    haze: $("haze"),
    onStats: DEBUG
      ? (s) => ($("stats").textContent = `fps ${s.fps} · quality ${s.quality} · particles ${s.count}${extraStats()}`)
      : null,
  });
}

function showMain() {
  $("start").hidden = true;
  $("hud").hidden = false;
  $("panel").hidden = false;
}

// ---------------------------------------------------------------- demo mode

function runDemo() {
  const state = { district: "Сонгинохайрхан", setting: "outdoor", mask: "none", purifier: false };
  const startNotes = [];
  let data = null;
  let scene = null;

  function update() {
    if (!data) return;
    const d = data.districts[state.district];
    const base = d?.pm25 ?? null;
    const eff = effectivePm25({ districtPm25: base, setting: state.setting, mask: state.mask, purifier: state.purifier });
    const noProtection = effectivePm25({ districtPm25: base, setting: state.setting });
    const cat = aqiFromPm25(eff.value);
    scene?.setVisual(visualFor(eff.value));

    $("value").textContent = eff.value == null ? "–" : String(Math.round(eff.value));
    $("cat").textContent = cat ? `${cat.label} · AQI ${cat.aqi}` : "";
    $("cat").style.background = cat?.color ?? "transparent";

    const protectedNow = noProtection.value != null && eff.value != null && eff.value < noProtection.value;
    const where = state.setting === "outdoor" ? "гадаа" : "дотор";
    $("delta").textContent = protectedNow
      ? `Хамгаалалтгүй үед ${Math.round(noProtection.value)} → одоо ${Math.round(eff.value)} µg/m³`
      : `Дүүргийн дундаж ${base == null ? "–" : Math.round(base)} µg/m³, ${where}`;

    $("meta").textContent = data.source === "model"
      ? `Загварын тооцоо (CAMS, Open-Meteo), сүүлийн ${data.window.hours} цагийн дундаж, ${fmtTime(data.window.end)} хүртэл`
      : `Сүүлийн 24 цагийн дундаж, шинэчилсэн: ${fmtTime(data.window.end)} · станц ${d.used}/${d.total} (хот: ${data.city.used}/${data.city.total})`;

    const notes = [...startNotes];
    if (data.source === "model") notes.push("Станцын өгөгдөл ачаалагдсангүй. Дүүргээр ялгаагүй, хотын нэг утга.");
    else if (d.fallback) notes.push(d.total === 0
      ? "Энэ дүүрэгт станц байхгүй тул хотын дунджийг харуулж байна."
      : "Энэ дүүргийн станцуудаас хүчинтэй утга ирээгүй тул хотын дунджийг харуулж байна.");
    if (state.setting !== "outdoor") notes.push("Дотор утга нь ойролцоо тооцоо.");
    $("note").textContent = notes.join(" ");

    // Advice, tip and alert describe the outdoor air itself (as in experiment mode), so a mask
    // or purifier choice never turns them into "the air is clean".
    const outdoorCat = aqiFromPm25(base);
    renderAdvice(outdoorCat?.key);

    // threshold alert
    const alertOn = outdoorCat != null && outdoorCat.aqi > ALERT_AQI;
    $("alert").hidden = !alertOn;
    $("alert").textContent = alertOn
      ? `Гадаа агаар ${outdoorCat.label.toLowerCase()} (AQI ${outdoorCat.aqi}). Гадуур явахаа багасгаарай.`
      : "";
    $("tip").hidden = !outdoorCat;
    $("tip").textContent = outdoorCat ? TOP_TIP[adviceLevel(outdoorCat.key)] : "";

    const outdoor = state.setting === "outdoor";
    document.querySelectorAll('[data-name="mask"] button').forEach((b) => (b.disabled = !outdoor));
    document.querySelectorAll('[data-name="purifier"] button').forEach((b) => (b.disabled = outdoor));
  }

  const sel = $("district");
  for (const name of DISTRICTS) {
    const o = document.createElement("option");
    o.value = o.textContent = name;
    sel.append(o);
  }
  sel.value = state.district;
  sel.addEventListener("change", () => { state.district = sel.value; update(); });
  setupSegments((name, value) => {
    state[name] = name === "purifier" ? value === "on" : value;
    update();
  });
  setupFold();

  $("go").addEventListener("click", async () => {
    // iOS: the motion permission request must be the first thing in the tap handler.
    const orientP = requestOrientationPermission();
    $("go").disabled = true;
    $("startmsg").textContent = "Ачаалж байна…";

    const [orientation, stream, loaded] = await Promise.all([
      orientP,
      startCamera($("cam")),
      loadData().catch((e) => { console.error(e); return null; }),
    ]);
    if (!loaded) {
      $("startmsg").textContent = "Өгөгдөл ачаалж чадсангүй. Интернэт холболтоо шалгаад дахин оролдоно уу.";
      $("go").disabled = false;
      return;
    }
    data = loaded;
    if (!stream) {
      $("nocam").style.display = "block";
      startNotes.push("Камер нээгдсэнгүй, дэвсгэр зураг харуулж байна.");
    }
    if (orientation === "denied") startNotes.push("Хөдөлгөөн мэдрэгчийн зөвшөөрөл өгөөгүй: хуруугаараа чирж эргүүлнэ үү.");

    scene = makeScene(() => ` · orientation ${orientation}`);
    scene.start();
    update();
    showMain();
  });
}

// ---------------------------------------------------------------- experiment mode

function buildIdxBar() {
  $("idxbar").replaceChildren(...AQI_BREAKPOINTS.map((b) => {
    const s = document.createElement("span");
    s.style.background = b.color;
    return s;
  }));
  $("idxlabels").replaceChildren(...AQI_BREAKPOINTS.map((b) => {
    const s = document.createElement("span");
    s.textContent = `${b.iLo}–${b.iHi}`;
    return s;
  }));
}

function idxMarkerPercent(cat) {
  const b = AQI_BREAKPOINTS[cat.index];
  const within = (cat.aqi - b.iLo) / (b.iHi - b.iLo);
  return ((cat.index + Math.min(1, Math.max(0, within))) / AQI_BREAKPOINTS.length) * 100;
}

function runExperiment(exp) {
  const { group } = exp;
  const state = { mask: "none" };
  let scenario = null;
  let scene = null;
  let stream = null;

  // Hide every user choice except the mask toggle, which all groups get.
  for (const id of ["g-district", "g-setting", "g-purifier"]) $(id).hidden = true;
  $("g-mask").querySelector("label").textContent = "Маск зүүвэл яах вэ? Товчийг дарж үзээрэй";

  $("start-title").textContent = "Агаарын чанарын мэдээлэл";
  $("start-text").textContent =
    `Та ${EXPOSURE_SECONDS} секундийн турш Улаанбаатарын агаарын чанарын жишээ мэдээлэл үзнэ. ` +
    "Маскны товчуудыг дарж үзэж болно. Хугацаа дуусахад асуулга нээгдэнэ.";
  $("start-privacy").textContent = group === "ar"
    ? "Камер болон утасны хөдөлгөөн мэдрэгчийг ашиглах зөвшөөрөл асууна. Зураг хадгалахгүй, хаашаа ч илгээхгүй."
    : "Энд таны хувийн мэдээллийг цуглуулахгүй.";

  if (group !== "ar") $("disclaimer").textContent = "Энэ бол жишээ нөхцөл, бодит цагийн мэдээ биш.";
  else $("disclaimer").textContent =
    "Энэ бол жишээ нөхцөл, бодит цагийн мэдээ биш. Дүрслэл нь хэмжилт биш: камерын зургаас бохирдлыг " +
    "хэмждэггүй, утааны нягтыг өгөгдсөн PM2.5 утгаас AQI-ийн босгонд суурилж гаргасан.";

  if (group === "idx") buildIdxBar();

  function update() {
    const base = scenario.pm25_ugm3;
    const none = effectivePm25({ districtPm25: base, setting: scenario.setting });
    const eff = effectivePm25({ districtPm25: base, setting: scenario.setting, mask: state.mask });
    const masked = eff.value < none.value;

    if (group === "num") {
      $("value").textContent = String(Math.round(eff.value));
      $("delta").textContent = masked
        ? `Маскгүй үед ${Math.round(none.value)} → маск зүүвэл ${Math.round(eff.value)} µg/m³`
        : "Маскгүй үеийн утга";
    } else if (group === "idx") {
      const c0 = aqiFromPm25(none.value);
      const c = aqiFromPm25(eff.value);
      const big = $("idxbig");
      big.style.background = c.color;
      big.querySelector(".n").textContent = `AQI ${c.aqi}`;
      big.querySelector(".l").textContent = c.label;
      $("idxmark").style.left = `${idxMarkerPercent(c)}%`;
      $("delta").textContent = masked
        ? `Маскгүй үед AQI ${c0.aqi} (${c0.label}) → маск зүүвэл AQI ${c.aqi} (${c.label})`
        : "Маскгүй үеийн индекс";
    } else {
      scene.setVisual(visualFor(eff.value));
      $("delta").textContent = masked ? "Маск зүүсэн үед" : "Маскгүй үед";
    }
  }

  function finish() {
    scene?.dispose();
    stopCamera(stream);
    $("hud").hidden = true;
    $("panel").hidden = true;
    $("end").hidden = false;
    const url = buildFormUrl(FORM_URL, exp);
    if (url) {
      $("end-text").textContent = "Асуулга руу шилжиж байна…";
      const a = $("end-link");
      a.href = url;
      a.hidden = false;
      setTimeout(() => location.assign(url), 1200);
    } else {
      $("end-text").textContent = `Асуулгын холбоос тохируулаагүй байна. Бүлэг: ${group}, хувилбар: ${exp.scenario}.`;
    }
  }

  function startTimer() {
    const t0 = performance.now();
    const timer = $("timer");
    timer.hidden = false;
    const tick = () => {
      const left = EXPOSURE_SECONDS - (performance.now() - t0) / 1000;
      timer.textContent = formatCountdown(left);
      if (left <= 0) {
        clearInterval(iv);
        finish();
      }
    };
    const iv = setInterval(tick, 250);
    tick();
  }

  setupSegments((name, value) => {
    if (name === "mask") { state.mask = value; update(); }
  });
  setupFold();

  $("go").addEventListener("click", async () => {
    // AR: the iOS motion permission request must come first in the tap handler.
    const orientP = group === "ar" ? requestOrientationPermission() : Promise.resolve("n/a");
    $("go").disabled = true;
    $("startmsg").textContent = "Ачаалж байна…";

    let orientation;
    try {
      [orientation, stream, scenario] = await Promise.all([
        orientP,
        group === "ar" ? startCamera($("cam")) : Promise.resolve(null),
        loadScenario(exp.scenario),
      ]);
    } catch (e) {
      console.error(e);
      $("startmsg").textContent = "Хувилбар ачаалж чадсангүй. Судлаачид хэлнэ үү.";
      return;
    }

    const base = scenario.pm25_ugm3;
    const where = scenario.setting === "outdoor" ? "гадаа" : "дотор";
    $("meta").textContent = `Жишээ нөхцөл: ${scenario.district} дүүрэг, ${where}, сүүлийн 24 цагийн дундаж`;
    renderAdvice(aqiFromPm25(base).key); // identical for all groups, independent of the toggle

    if (group === "num") {
      $("cat").hidden = true;
    } else if (group === "idx") {
      $("numrow").hidden = true;
      $("idxcard").hidden = false;
    } else {
      $("numrow").hidden = true;
      if (!stream) $("nocam").style.display = "block";
      scene = makeScene(() => ` · orientation ${orientation}`);
      scene.start();
    }

    update();
    showMain();
    startTimer();
  });
}

// ---------------------------------------------------------------- entry

const exp = parseExperiment(location.search);
if (exp?.error) {
  // Never fall back to demo with a broken experiment link.
  $("go").disabled = true;
  $("startmsg").textContent = "Туршилтын холбоос буруу байна. Судлаачид хэлнэ үү.";
  console.error(exp.error);
} else if (exp) {
  runExperiment(exp);
} else {
  runDemo();
}
