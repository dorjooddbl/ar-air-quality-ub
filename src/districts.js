// Station -> district mapping for Ulaanbaatar.
// Source: NAMEM station list, https://agaar.gov.mn/web/stationInfo?pMENU_SN=93 (accessed 2026-12-09),
// district taken from each station's address. Codes and names as returned by the open data
// portal (dataset 1). See docs/DATA_SOURCES.md §4.

export const DISTRICTS = [
  "Баянгол",
  "Баянзүрх",
  "Сонгинохайрхан",
  "Сүхбаатар",
  "Хан-Уул",
  "Чингэлтэй",
  "Налайх",
  "Багануур",
  "Багахангай",
];

export const STATION_DISTRICT = {
  "12301": "Баянзүрх", // Бөхийн өргөө
  "12303": "Баянзүрх", // Ургах наран
  "12304": "Баянзүрх", // Шархад
  "12305": "Баянзүрх", // Амгалан-3
  "12306": "Баянзүрх", // Шинэ 100 айл төв
  "12401": "Сонгинохайрхан", // 1-р хороолол
  "12402": "Сонгинохайрхан", // Толгойт-1
  "12403": "Сонгинохайрхан", // Баянхошуу-6
  "12404": "Сонгинохайрхан", // 5 Шар
  "12501": "Сүхбаатар", // 100 айл
  "12503": "Сүхбаатар", // 5 буудал
  "12504": "Сүхбаатар", // Дамбадаржаа-5
  "12601": "Хан-Уул", // Мишээл экспо
  "12602": "Хан-Уул", // Витафит милк
  "12603": "Хан-Уул", // Богд хааны ордон музей
  "12604": "Хан-Уул", // Яармаг
  "12605": "Хан-Уул", // Нисэх-4
  "12701": "Чингэлтэй", // Хайлааст
  "12801": "Баянгол", // Баруун 4 зам
  "12802": "Баянгол", // MНTҮ-2
  "12803": "Баянгол", // 3, 4-р Хорооллын эцэс
  "12901": "Налайх", // Налайх
};

/** District for a station code, or null if the station is not in Ulaanbaatar. */
export function districtOf(code) {
  return STATION_DISTRICT[String(code)] ?? null;
}

/** Districts that have at least one mapped station. */
export function districtsWithStations() {
  return DISTRICTS.filter((d) => Object.values(STATION_DISTRICT).includes(d));
}
