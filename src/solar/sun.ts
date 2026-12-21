// Модель положения солнца и выработки панели.

// Потребление электроники трекера, Вт:
// - Arduino UNO с 4 LDR: ~0.25 Вт, работает круглосуточно;
// - азимутальный мотор (12 В, редукторный): ~3 Вт под нагрузкой;
// - высотный мотор: ~2 Вт под нагрузкой.
export const ARDUINO_W = 0.25;
export const AZIMUTH_MOTOR_W = 3;
export const ELEVATION_MOTOR_W = 2;

// Ключевая скорость слежения: полный оборот по азимуту (~PI рад) за световой
// день (~12 ч) => средняя угловая скорость. Мотор потребляет номинал,
// когда вращается с этой скоростью.
const TRACK_SWEEP_RAD = Math.PI;
const DAYLIGHT_HOURS = 12;
export const REFERENCE_TRACK_SPEED = TRACK_SWEEP_RAD / (DAYLIGHT_HOURS * 3600); // рад/с

export interface SunPosition {
  // Высота над горизонтом в радианах (может быть отрицательной ночью).
  altitude: number;
  // Азимут в радианах: 0 = север, PI/2 = восток, PI = юг.
  azimuth: number;
}

export interface SiteConfig {
  // Широта в градусах (положительная = северное полушарие).
  latitudeDeg: number;
  // Наклон оси Земли даёт сезонный угол (упрощённо, день года).
  dayOfYear: number;
  // Средняя температура воздуха за день, °C (влияет на КПД панелей).
  airTempC: number;
  // Облачность 0..1: 0 - ясное небо, 1 - сплошные тучи.
  cloudiness: number;
}

export const SITE_LAT = 54.9; // широта Альметьевска

export const DEFAULT_CITY = {
  name: 'Альметьевск',
  latitudeDeg: 54.9,
};

// Климат Альметьевска: средняя температура, облачность и число солнечных
// дней по месяцам (данные обобщены по открытым сводкам погоды).
export interface MonthClimate {
  name: string; // 'Январь' и т.д.
  dayOfYear: number; // репрезентативный день года
  airTempC: number; // средняя температура воздуха
  cloudiness: number; // средняя облачность 0..1
  sunnyDays: number; // среднее число солнечных дней в месяце
}

export const ALMETEVSK_MONTHS: MonthClimate[] = [
  { name: 'Январь', dayOfYear: 15, airTempC: -12, cloudiness: 0.68, sunnyDays: 4 },
  { name: 'Февраль', dayOfYear: 45, airTempC: -11, cloudiness: 0.65, sunnyDays: 5 },
  { name: 'Март', dayOfYear: 75, airTempC: -4, cloudiness: 0.55, sunnyDays: 7 },
  { name: 'Апрель', dayOfYear: 105, airTempC: 7, cloudiness: 0.5, sunnyDays: 8 },
  { name: 'Май', dayOfYear: 135, airTempC: 15, cloudiness: 0.45, sunnyDays: 10 },
  { name: 'Июнь', dayOfYear: 165, airTempC: 19, cloudiness: 0.42, sunnyDays: 11 },
  { name: 'Июль', dayOfYear: 197, airTempC: 21, cloudiness: 0.42, sunnyDays: 11 },
  { name: 'Август', dayOfYear: 228, airTempC: 19, cloudiness: 0.42, sunnyDays: 10 },
  { name: 'Сентябрь', dayOfYear: 258, airTempC: 13, cloudiness: 0.47, sunnyDays: 8 },
  { name: 'Октябрь', dayOfYear: 288, airTempC: 5, cloudiness: 0.55, sunnyDays: 5 },
  { name: 'Ноябрь', dayOfYear: 318, airTempC: -3, cloudiness: 0.65, sunnyDays: 3 },
  { name: 'Декабрь', dayOfYear: 344, airTempC: -9, cloudiness: 0.7, sunnyDays: 3 },
];

// Сценарии: все 12 месяцев Альметьевска.
export const ALMETEVSK_SCENARIOS: Array<{ key: string; label: string; site: SiteConfig }> =
  ALMETEVSK_MONTHS.map((m) => ({
    key: `alm-${m.name.toLowerCase()}`,
    label: `Альметьевск: ${m.name.toLowerCase()}`,
    site: {
      latitudeDeg: SITE_LAT,
      dayOfYear: m.dayOfYear,
      airTempC: m.airTempC,
      cloudiness: m.cloudiness,
    },
  }));

export const CLOUD_PRESETS = [
  { key: 'clear', label: 'Ясно', cloudiness: 0 },
  { key: 'partly', label: 'Переменная облачность', cloudiness: 0.35 },
  { key: 'overcast', label: 'Постоянная облачность', cloudiness: 0.7 },
] as const;

// Модель погоды: облачность колеблется в течение дня вокруг среднего значения.
export function cloudinessAt(hour: number, site: SiteConfig): number {
  const base = site.cloudiness;
  const wobble = 0.12 * Math.sin((hour / 24) * 2 * Math.PI * 2.3 + 1.7);
  return Math.max(0, Math.min(1, base + wobble));
}

const DEG = Math.PI / 180;
const MAX_PANEL_W = 320; // Вт номинал одной панели в симуляции.

/**
 * Упрощённая модель пути солнца за один день:
 * восход ~6:00, зенит ~12:00, закат ~18:00 (равноденствие),
 * сезонный сдвиг максимума высоты = широта - 23.5 * cos(день года).
 */
export function sunPosition(
  hour: number,
  site: SiteConfig
): SunPosition {
  const lat = site.latitudeDeg * DEG;
  const decl = 23.5 * DEG * Math.cos(((site.dayOfYear - 172) / 365) * 2 * Math.PI);

  // Часовой угол: 0 в полдень, -PI на восходе, +PI на закате (12-часовой день).
  const hourAngle = ((hour - 12) / 12) * Math.PI;

  const sinAlt =
    Math.sin(lat) * Math.sin(decl) +
    Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  const altitude = Math.asin(Math.max(-1, Math.min(1, sinAlt)));

  // Азимут от севера, положительный к западу от юга -> переводим в 0..2PI
  // со временем через восток.
  const cosAz =
    (Math.sin(decl) - Math.sin(altitude) * Math.sin(lat)) /
    Math.max(1e-6, Math.cos(altitude) * Math.cos(lat));
  let azimuth = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (hour > 12) azimuth = 2 * Math.PI - azimuth;

  return { altitude, azimuth };
}

/**
 * Мгновенное потребление трекера, Вт.
 * arduinoW - всегда (круглосуточная работа платы);
 * моторы - пропорционально угловой скорости слежения относительно
 * референсной (пол-оборота за день). Ночью трекер стоит - моторы не тратят.
 */
export function trackerConsumptionW(
  trackSpeedAz: number,
  trackSpeedAlt: number,
  isNight: boolean
): number {
  if (isNight) return ARDUINO_W;
  const az = AZIMUTH_MOTOR_W * Math.min(1.5, Math.abs(trackSpeedAz) / REFERENCE_TRACK_SPEED);
  const alt = ELEVATION_MOTOR_W * Math.min(1.5, Math.abs(trackSpeedAlt) / REFERENCE_TRACK_SPEED);
  return ARDUINO_W + az + alt;
}

export interface PanelState {
  // Нормаль панели в сферических координатах (та же система, что у солнца).
  altitude: number;
  azimuth: number;
}

export const FLAT_PANEL: PanelState = { altitude: Math.PI / 2, azimuth: 0 };

// Статичная панель: наклонена под углом широты, смотрит на юг.
export function fixedPanelAt(site: SiteConfig): PanelState {
  const tilt = Math.max(0, Math.min(90, site.latitudeDeg)) * DEG;
  return { altitude: Math.PI / 2 - tilt, azimuth: Math.PI };
}

/**
 * Мгновенная выработка панели, доля от номинала.
 * 1. Прямое излучение: cos угла между нормалью и солнцем, ослабленное
 *    облачностью (облака режут прямую компоненту почти полностью).
 * 2. Рассеянная компонента: приходит со всего неба, зависит от того, сколько
 *    неба «видит» панель (cos наклона/2 + 1/2), от облачности почти не зависит.
 * 3. Температурный коэффициент: при нагреве выше 25°C панель теряет ~0.4%/°C.
 */
export function panelPowerIrradiance(
  panel: PanelState,
  sun: SunPosition,
  site: SiteConfig,
  hour: number,
  cellTempC: number
): number {
  if (sun.altitude <= 0) return 0;
  const cosIncidence = Math.max(0,
    Math.sin(panel.altitude) * Math.sin(sun.altitude) +
    Math.cos(panel.altitude) * Math.cos(sun.altitude) *
      Math.cos(panel.azimuth - sun.azimuth)
  );
  const clouds = cloudinessAt(hour, site);

  // Прямая компонента: атмосфера + облака (облака гасят лучи плавно,
  // как в реальности: при 40% облачности панель получает ~75% прямых лучей).
  const airMass = 1 / Math.max(0.15, Math.sin(sun.altitude));
  const direct = cosIncidence * Math.exp(-0.14 * airMass) * (1 - 0.9 * Math.pow(clouds, 1.5));

  // Рассеянная компонента: панель видит часть небесной полусферы.
  const skyView = 0.5 * (1 + Math.cos(Math.PI / 2 - panel.altitude));
  const diffuse = 0.12 * skyView * (0.35 + 0.65 * clouds) * Math.sin(Math.max(0, sun.altitude));

  const raw = direct + diffuse;

  // Температурная поправка (потери при нагреве ячеек выше 25°C).
  const tempLoss = 1 - 0.004 * Math.max(0, cellTempC - 25);
  return Math.max(0, raw * tempLoss);
}

/**
 * Температура ячеек: воздух + нагрев на солнце (прямым излучением),
 * ветер не моделируем. NOCT-подобная модель: до +30°C на ярком солнце.
 */
export function cellTemperatureC(sun: SunPosition, site: SiteConfig, hour: number): number {
  if (sun.altitude <= 0) return site.airTempC;
  const clouds = cloudinessAt(hour, site);
  const heating = 30 * Math.sin(sun.altitude) * Math.pow(1 - clouds, 1.5);
  return site.airTempC + heating;
}

/**
 * Панель-трекер: два мотора наводят нормаль точно на солнце (высота + азимут).
 * Упрощение реального Arduino-трекера с LDR-датчиками.
 */
export function trackerPanel(sun: SunPosition): PanelState {
  if (sun.altitude <= 0) {
    // Ночью - парковочное положение (плоско).
    return FLAT_PANEL;
  }
  return { altitude: sun.altitude, azimuth: sun.azimuth };
}

export interface DayProfile {
  hours: number[];
  fixedPower: number[]; // 0..1 мгновенная доля от номинала
  trackerPower: number[];
  cellTempC: number[]; // температура ячеек в этот момент
  cloudiness: number[]; // облачность в этот момент
  trackerConsumption: number[]; // Вт потребления трекера в этот момент
  fixedEnergy: number; // кВт·ч за сутки (в клеммах панели)
  trackerEnergy: number;
  trackerConsumptionWh: number; // кВт·ч потреблено трекером за сутки
  trackerNetEnergy: number; // кВт·ч чистой энергии в батарее (с учётом КПД)
  fixedNetEnergy: number;
  gainPct: number; // прирост трекера над статичной панелью
  netGainPct: number; // прирост по ЧИСТОЙ энергии в батареях
  avgCellTempC: number; // средняя температура ячеек за световой день
}

export function simulateDay(site: SiteConfig): DayProfile {
  const hours: number[] = [];
  const fixedPower: number[] = [];
  const trackerPower: number[] = [];
  const cellTemps: number[] = [];
  const cloudArr: number[] = [];
  const trackerConsumption: number[] = [];
  let fixedEnergy = 0;
  let trackerEnergy = 0;
  let trackerConsumptionWh = 0;
  let tempSum = 0;
  let tempCount = 0;

  const STEP = 0.1;
  const prevAz: number[] = [];
  for (let h = 0; h <= 24; h += STEP) {
    const sun = sunPosition(h, site);
    const fixedPanel = fixedPanelAt(site);
    const tC = cellTemperatureC(sun, site, h);
    const fp = panelPowerIrradiance(fixedPanel, sun, site, h, tC);
    const trState = trackerPanel(sun);
    const tp = panelPowerIrradiance(trState, sun, site, h, tC);

    // Угловая скорость слежения (рад/с) по разности положений.
    let azSpeed = 0;
    let altSpeed = 0;
    if (prevAz.length > 0) {
      let dAz = trState.azimuth - prevAz[0];
      if (dAz > Math.PI) dAz -= 2 * Math.PI;
      if (dAz < -Math.PI) dAz += 2 * Math.PI;
      azSpeed = Math.abs(dAz) / (STEP * 3600);
      altSpeed = Math.abs(trState.altitude - prevAz[1]) / (STEP * 3600);
    }
    prevAz[0] = trState.azimuth;
    prevAz[1] = trState.altitude;

    const consW = trackerConsumptionW(azSpeed, altSpeed, sun.altitude <= 0);

    hours.push(h);
    fixedPower.push(fp);
    trackerPower.push(tp);
    cellTemps.push(tC);
    cloudArr.push(cloudinessAt(h, site));
    trackerConsumption.push(consW);
    fixedEnergy += fp * STEP;
    trackerEnergy += tp * STEP;
    trackerConsumptionWh += consW * STEP;
    if (sun.altitude > 0) {
      tempSum += tC;
      tempCount += 1;
    }
  }

  const gainPct =
    fixedEnergy > 0 ? ((trackerEnergy - fixedEnergy) / fixedEnergy) * 100 : 0;

  // КПД заряд-разряда аккумулятора: 4% потерь.
  const BATT_EFF = 0.96;
  const fixedKwh = fixedEnergy * MAX_PANEL_W / 1000;
  const trackerKwh = trackerEnergy * MAX_PANEL_W / 1000;
  const consKwh = trackerConsumptionWh / 1000;
  const trackerNetEnergy = (trackerKwh - consKwh) * BATT_EFF;
  const fixedNetEnergy = fixedKwh * BATT_EFF;
  const netGainPct =
    fixedNetEnergy > 0
      ? ((trackerNetEnergy - fixedNetEnergy) / fixedNetEnergy) * 100
      : 0;

  return {
    hours,
    fixedPower,
    trackerPower,
    cellTempC: cellTemps,
    cloudiness: cloudArr,
    trackerConsumption,
    fixedEnergy: fixedKwh,
    trackerEnergy: trackerKwh,
    trackerConsumptionWh: consKwh,
    trackerNetEnergy,
    fixedNetEnergy,
    gainPct,
    netGainPct,
    avgCellTempC: tempCount > 0 ? tempSum / tempCount : site.airTempC,
  };
}

export interface ScenarioResult {
  key: string;
  label: string;
  site: SiteConfig;
  fixedKwh: number;
  trackerKwh: number;
  trackerConsKwh: number;
  gainPct: number;
  netGainPct: number;
  avgCellTempC: number;
}

// Готовые сценарии-исходы: все 12 месяцев Альметьевска.
export const SCENARIOS: Array<{ key: string; label: string; site: SiteConfig }> =
  ALMETEVSK_SCENARIOS;

export function runScenario(s: { key: string; label: string; site: SiteConfig }): ScenarioResult {
  const day = simulateDay(s.site);
  return {
    key: s.key,
    label: s.label,
    site: s.site,
    fixedKwh: day.fixedEnergy,
    trackerKwh: day.trackerEnergy,
    trackerConsKwh: day.trackerConsumptionWh,
    gainPct: day.gainPct,
    netGainPct: day.netGainPct,
    avgCellTempC: day.avgCellTempC,
  };
}

// --- Экономика: материалы и окупаемость (средние рыночные цены, руб., 2026) ---
export interface CostItem {
  key: string;
  label: string;
  priceRub: number;
  note: string;
}

export const TRACKER_COST_ITEMS: CostItem[] = [
  { key: 'panel', label: 'Солнечная панель 320 Вт', priceRub: 15500, note: 'монокристалл' },
  { key: 'battery', label: 'Аккумулятор 500 Вт·ч (LiFePO4)', priceRub: 11000, note: ' + BMS' },
  { key: 'arduino', label: 'Arduino UNO + 4 LDR + провода', priceRub: 3000, note: 'датчики, макетка' },
  { key: 'motors', label: '2 мотор-редуктора + драйверы', priceRub: 4500, note: '12 В, азимут + высота' },
  { key: 'frame', label: 'Рама, кронштейны, крепёж', priceRub: 6500, note: 'сталь, покраска' },
  { key: 'misc', label: 'Кабели, коннекторы, контроллер заряда', priceRub: 4500, note: 'мелочи' },
];

export const FIXED_COST_ITEMS: CostItem[] = [
  { key: 'panel', label: 'Солнечная панель 320 Вт', priceRub: 15500, note: 'монокристалл' },
  { key: 'battery', label: 'Аккумулятор 500 Вт·ч (LiFePO4)', priceRub: 11000, note: ' + BMS' },
  { key: 'frame', label: 'Опора, крепёж, кабели', priceRub: 5500, note: 'стационарная рама' },
  { key: 'misc', label: 'Контроллер заряда, коннекторы', priceRub: 4000, note: 'мелочи' },
];

export const ELECTRICITY_RUB_PER_KWH = 7; // средний тариф, руб/кВт·ч (2026)

export function totalCost(items: CostItem[]): number {
  return items.reduce((s, i) => s + i.priceRub, 0);
}

export function formatHour(h: number): string {
  const hh = Math.floor(h) % 24;
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
