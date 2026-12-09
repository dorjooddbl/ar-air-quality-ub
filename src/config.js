// Central constants. Every coefficient carries its source; see docs/DECISIONS.md (D8–D12).

// ---------------------------------------------------------------- data sources
// Verified 2026-12-09, see docs/DATA_SOURCES.md.
export const PORTAL_BASE = "https://open.ulaanbaatar.mn/apiv1";
export const PORTAL_DATASET_ID = 1;
export const PORTAL_TZ_OFFSET_HOURS = 8; // measured_at has no zone; treated as Ulaanbaatar time (D9)

// JSON keys exactly as the portal returns them.
export const PORTAL_KEYS = {
  code: "Станцын код",
  name: "Станцын нэр",
  time: "Хэмжилт хийсэн хугацаа",
  pm25: "PM25 тоосонцор",
  pm25_24h: "PM25-ийн 24 цагийн дундаж", // stored for comparison only (D8)
};

export const LATEST_JSON_URL = "./data/latest.json";

// Open-Meteo fallback (CAMS model, not a measurement).
export const OPEN_METEO_URL =
  "https://air-quality-api.open-meteo.com/v1/air-quality" +
  "?latitude=47.9186&longitude=106.9177&hourly=pm2_5" +
  "&timezone=Asia%2FUlaanbaatar&past_days=1&forecast_days=1";

// ---------------------------------------------------------------- validity (D10)
export const PM25_MIN_EXCLUSIVE = 0; // values <= 0 are invalid
export const PM25_MAX = 1000; // values > 1000 µg/m³ are invalid
export const WINDOW_HOURS = 24;
// 75% completeness (18 of 24 hours), following the US EPA convention for 24-h PM2.5 averages
// (40 CFR Part 50, Appendix N). // UNVERIFIED: section not re-read for this project.
export const MIN_VALID_HOURS = 18;
// A station is stale if its last valid hour is older than this, measured from the newest
// timestamp in the dataset (not wall clock: the portal syncs once a day).
export const STALE_HOURS = 3;

// ---------------------------------------------------------------- exposure coefficients (D12)
// setting_factor: indoor PM2.5 relative to outdoor.
// UNVERIFIED: no Ulaanbaatar study with a direct indoor/outdoor ratio for apartments was found.
// Placeholder. Indoor tracks outdoor in UB winter (Proc. Mongolian Acad. Sci. 2018,
// doi:10.5564/PMAS.V58I1.971) but the ratio itself was not read.
export const INDOOR_APT = 0.7;
// UNVERIFIED: ger households have indoor stove sources; personal exposure is higher than
// apartments (UB cohort, ger GM 100 vs apartment 31.5 µg/m³). No reduction is applied.
export const INDOOR_GER = 1.0;

// mask filtration fraction (outdoor only).
// UNVERIFIED: fitted filtration ranges reported in lab studies: N95/KN95 83–99%,
// surgical 38–88% (ear loops ~38%), cloth 16–55%. Midpoint-ish values chosen.
// Sources to verify: PMC12011288 (fitted filtration, 2025); NREL fy22osti/80567.
export const MASK_BASIC = 0.4;
export const MASK_N95 = 0.9;

// portable HEPA air cleaner (indoor only).
// UGAAR RCT, Ulaanbaatar apartments: indoor PM2.5 29% (95% CI 21–37%) lower with HEPA cleaners
// (Barn et al., Sci Total Environ 2018). // UNVERIFIED: taken from the abstract, full text not read.
export const PURIFIER = 0.29;

// ---------------------------------------------------------------- AQI (US EPA, 2024 revision)
// Source: US EPA, "Technical Assistance Document for the Reporting of Daily Air Quality – the
// Air Quality Index (AQI)", May 2024 (PM2.5 NAAQS revision of Feb 2024). Concentrations are
// 24-h µg/m³, truncated to 1 decimal.
export const AQI_BREAKPOINTS = [
  { cLo: 0.0, cHi: 9.0, iLo: 0, iHi: 50, key: "good", label: "Сайн", color: "#00e400" },
  { cLo: 9.1, cHi: 35.4, iLo: 51, iHi: 100, key: "moderate", label: "Дунд зэрэг", color: "#ffff00" },
  { cLo: 35.5, cHi: 55.4, iLo: 101, iHi: 150, key: "usg", label: "Мэдрэг бүлэгт эрүүл бус", color: "#ff7e00" },
  { cLo: 55.5, cHi: 125.4, iLo: 151, iHi: 200, key: "unhealthy", label: "Эрүүл бус", color: "#ff0000" },
  { cLo: 125.5, cHi: 225.4, iLo: 201, iHi: 300, key: "very_unhealthy", label: "Маш эрүүл бус", color: "#8f3f97" },
  { cLo: 225.5, cHi: 325.4, iLo: 301, iHi: 500, key: "hazardous", label: "Аюултай", color: "#7e0023" },
];

// ---------------------------------------------------------------- visual mapping
// Threshold-based depiction, not a physical model (CLAUDE.md rule 4).
export const VISUAL = {
  MAX_COUNT: 6000, // particles at PM_FULL and above
  MIN_COUNT: 80, // something visible even in clean air
  PM_FULL: 300, // µg/m³ at which the scene is "full"
  COUNT_GAMMA: 0.8, // < 1 makes low-mid values more visible
  SIZE_MIN: 0.08, // world units with size attenuation
  SIZE_MAX: 0.22,
  OPACITY_MIN: 0.25,
  OPACITY_MAX: 0.85,
  HAZE_MAX: 0.7, // CSS haze layer alpha
  HAZE_GAMMA: 0.6, // < 1 makes mid values hazier
};

// ---------------------------------------------------------------- experiment
export const FORM_URL = ""; // set when the survey form exists
export const ENABLE_IDX = true;
export const EXPOSURE_SECONDS = 45;
