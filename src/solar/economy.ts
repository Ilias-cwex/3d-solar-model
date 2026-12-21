// Экономика: материалы по средним рыночным ценам (руб., 2026) и окупаемость.
import {
  ALMETEVSK_MONTHS,
  FIXED_COST_ITEMS,
  SITE_LAT,
  TRACKER_COST_ITEMS,
  ELECTRICITY_RUB_PER_KWH,
  simulateDay,
  totalCost,
} from './sun';

export { FIXED_COST_ITEMS, TRACKER_COST_ITEMS, ELECTRICITY_RUB_PER_KWH, totalCost };

export interface PaybackResult {
  fixedYears: number | null;
  trackerYears: number | null;
  yearFixedKwh: number;
  yearTrackerNetKwh: number;
}

/**
 * Срок окупаемости по типовому году Альметьевска: считаем все 12 месяцев
 * со средней температурой и облачностью каждого месяца.
 */
export function paybackAlmetevsk(): PaybackResult {
  let yearFixedKwh = 0;
  let yearTrackerNetKwh = 0;
  for (const m of ALMETEVSK_MONTHS) {
    const d = simulateDay({
      latitudeDeg: SITE_LAT,
      dayOfYear: m.dayOfYear,
      airTempC: m.airTempC,
      cloudiness: m.cloudiness,
    });
    // В месяце ~30,4 суток с такими же условиями.
    yearFixedKwh += d.fixedNetEnergy * 30.4;
    yearTrackerNetKwh += d.trackerNetEnergy * 30.4;
  }
  const fixedSavings = yearFixedKwh * ELECTRICITY_RUB_PER_KWH;
  const trackerSavings = yearTrackerNetKwh * ELECTRICITY_RUB_PER_KWH;
  return {
    fixedYears: fixedSavings > 0 ? totalCost(FIXED_COST_ITEMS) / fixedSavings : null,
    trackerYears: trackerSavings > 0 ? totalCost(TRACKER_COST_ITEMS) / trackerSavings : null,
    yearFixedKwh,
    yearTrackerNetKwh,
  };
}
