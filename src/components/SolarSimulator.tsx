import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Sun as SunIcon,
  Gauge,
  MapPin,
  Play,
  Pause,
  BarChart3,
  Zap,
  TrendingUp,
  RotateCcw,
  ChevronsLeftRight,
  BatteryCharging,
  Wallet,
  Layers,
  Home,
  CloudSun,
} from 'lucide-react';
import { createScene, type LiveFrame, type SceneHandles } from '@/scene/SolarScene';
import {
  ALMETEVSK_MONTHS,
  ARDUINO_W,
  AZIMUTH_MOTOR_W,
  CLOUD_PRESETS,
  DEFAULT_CITY,
  ELEVATION_MOTOR_W,
  SCENARIOS,
  cloudinessAt,
  formatHour,
  runScenario,
  simulateDay,
  sunPosition,
  type DayProfile,
  type SiteConfig,
} from '@/solar/sun';
import {
  ELECTRICITY_RUB_PER_KWH,
  FIXED_COST_ITEMS,
  TRACKER_COST_ITEMS,
  paybackAlmetevsk,
  totalCost,
} from '@/solar/economy';

const MAX_PANEL_W = 320; // Вт номинал одной панели в симуляции.
const BATTERY_WH = 500; // ёмкость накопителя, Вт·ч

function BatteryGauge({
  label,
  chargeFrac,
  wattsIn,
  wattsOut,
  dayInKwh,
  dayOutKwh,
  color,
}: {
  label: string;
  chargeFrac: number;
  wattsIn: number;
  wattsOut: number;
  dayInKwh: number;
  dayOutKwh: number;
  color: 'amber' | 'emerald';
}) {
  const pct = Math.min(100, Math.max(0, chargeFrac * 100));
  const barColor = color === 'amber' ? 'bg-amber-400' : 'bg-emerald-400';
  const pctColor = color === 'amber' ? 'text-amber-300' : 'text-emerald-300';
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div className="flex justify-between items-baseline mb-2">
        <span className="text-sm text-slate-300">{label}</span>
        <span className={`text-xl font-semibold tabular-nums ${pctColor}`}>{pct.toFixed(0)}%</span>
      </div>
      <div className="h-3 rounded-full bg-slate-800 overflow-hidden relative">
        <div
          className={`h-full rounded-full ${barColor} transition-[width] duration-200`}
          style={{ width: `${pct}%` }}
        />
        <div className="absolute inset-0 flex">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex-1 border-r border-slate-950 last:border-r-0" />
          ))}
        </div>
      </div>
      <div className="flex justify-between text-xs mt-2">
        <span className="text-emerald-400">+{wattsIn.toFixed(0)} Вт заряд</span>
        <span className="text-rose-400">−{wattsOut.toFixed(1)} Вт расход</span>
      </div>
      <div className="flex justify-between text-[11px] text-slate-400 mt-1.5 pt-1.5 border-t border-slate-800/80">
        <span>За сутки: добыто <span className="text-emerald-300 tabular-nums">{dayInKwh.toFixed(2)} кВт·ч</span></span>
        <span>израсходовано <span className="text-rose-300 tabular-nums">{dayOutKwh.toFixed(2)} кВт·ч</span></span>
      </div>
    </div>
  );
}

function PowerChart({ day, currentHour }: { day: DayProfile; currentHour: number }) {
  const W = 560;
  const H = 190;
  const pad = { top: 14, right: 12, bottom: 24, left: 40 };
  const [view, setView] = useState({ start: 0, end: 24 });
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{ px: number; start: number; end: number } | null>(null);

  // Колесо мыши: зум вокруг позиции курсора (нужен passive:false для preventDefault).
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * W;
      setView((v) => {
        const span = v.end - v.start;
        const factor = e.deltaY > 0 ? 1.25 : 0.8;
        const newSpan = Math.min(24, Math.max(1, span * factor));
        const hourAt = v.start + ((px - pad.left) / (W - pad.left - pad.right)) * span;
        let start = hourAt - ((hourAt - v.start) * newSpan) / span;
        start = Math.max(0, Math.min(24 - newSpan, start));
        return { start, end: start + newSpan };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);

  const span = view.end - view.start;
  const x = (h: number) => pad.left + ((h - view.start) / span) * (W - pad.left - pad.right);
  const maxP = Math.max(0.3, ...day.trackerPower);
  const y = (p: number) => H - pad.bottom - (p / maxP) * (H - pad.top - pad.bottom);

  const inView = day.hours
    .map((h, i) => ({ h, i }))
    .filter((p) => p.h >= view.start - 0.05 && p.h <= view.end + 0.05);

  const path = (arr: number[]) =>
    inView
      .map((p, k) => `${k === 0 ? 'M' : 'L'}${x(p.h).toFixed(1)},${y(arr[p.i]).toFixed(1)}`)
      .join(' ');

  const areaPath =
    inView.length > 1
      ? `${path(day.trackerPower)} L${x(inView[inView.length - 1].h).toFixed(1)},${y(0)} L${x(inView[0].h).toFixed(1)},${y(0)} Z`
      : '';

  // Адаптивный шаг оси времени: чем сильнее зум, тем мельче шаг.
  const stepH = span > 12 ? 6 : span > 6 ? 3 : span > 3 ? 2 : span > 1 ? 1 : 0.5;
  const ticks: number[] = [];
  for (let t = Math.ceil(view.start / stepH) * stepH; t <= view.end + 1e-6; t += stepH) ticks.push(t);

  const wattsTicks = [0.25, 0.5, 0.75, 1].map((f) => f * maxP);

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    dragRef.current = { px: e.clientX, start: view.start, end: view.end };
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dxPx = ((e.clientX - d.px) / rect.width) * W;
    const shift = -(dxPx / (W - pad.left - pad.right)) * (d.end - d.start);
    const newSpan = d.end - d.start;
    let start = d.start + shift;
    start = Math.max(0, Math.min(24 - newSpan, start));
    setView({ start, end: start + newSpan });
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div className="select-none">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto cursor-grab active:cursor-grabbing touch-pan-y"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onDoubleClick={() => setView({ start: 0, end: 24 })}
      >
        <defs>
          <linearGradient id="trackerFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22c55e" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#22c55e" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {/* Горизонтальная сетка с подписями мощности */}
        {wattsTicks.map((wp) => (
          <g key={wp}>
            <line x1={pad.left} y1={y(wp)} x2={W - pad.right} y2={y(wp)} stroke="#1e293b" strokeWidth="1" />
            <text x={pad.left - 5} y={y(wp) + 3} textAnchor="end" fontSize="9" fill="#64748b">
              {Math.round(wp * MAX_PANEL_W)}
            </text>
          </g>
        ))}
        {/* Нулевая линия и ось времени */}
        <line x1={pad.left} y1={y(0)} x2={W - pad.right} y2={y(0)} stroke="#475569" strokeWidth="1" />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} y1={pad.top} x2={x(t)} y2={H - pad.bottom} stroke="#1e293b" strokeWidth="1" />
            <text x={x(t)} y={H - 6} textAnchor="middle" fontSize="10" fill="#64748b">
              {formatHour(t)}
            </text>
          </g>
        ))}
        <text x={pad.left - 5} y={y(0) - 5} textAnchor="end" fontSize="9" fill="#64748b">
          Вт
        </text>
        <path d={areaPath} fill="url(#trackerFill)" />
        <path d={path(day.fixedPower)} fill="none" stroke="#f59e0b" strokeWidth="2.5" />
        <path d={path(day.trackerPower)} fill="none" stroke="#16a34a" strokeWidth="2.5" />
        {currentHour >= view.start && currentHour <= view.end && (
          <line
            x1={x(currentHour)}
            y1={pad.top}
            x2={x(currentHour)}
            y2={H - pad.bottom}
            stroke="#0f172a"
            strokeWidth="1.5"
            opacity="0.55"
          />
        )}
      </svg>
      <div className="flex items-center justify-between gap-3 text-xs text-slate-500 mt-1.5">
        <span>
          Показано {formatHour(view.start)}–{formatHour(view.end)} · колесо — приблизить, потяните — сдвинуть, двойной клик — сброс
        </span>
        {span < 23.9 && (
          <button
            onClick={() => setView({ start: 0, end: 24 })}
            className="text-amber-400 hover:text-amber-300 whitespace-nowrap"
          >
            Показать все сутки
          </button>
        )}
      </div>
    </div>
  );
}

export default function SolarSimulator() {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SceneHandles | null>(null);
  const hourRef = useRef(9);

  const [hour, setHour] = useState(9);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1); // множитель: 1× = 1 сек = 5 мин жизни
  const [latitude, setLatitude] = useState(DEFAULT_CITY.latitudeDeg);
  const [dayOfYear, setDayOfYear] = useState(ALMETEVSK_MONTHS[6].dayOfYear);
  const [airTempC, setAirTempC] = useState(ALMETEVSK_MONTHS[6].airTempC);
  const [cloudPreset, setCloudPreset] = useState<string>('clear');
  const [rain, setRain] = useState(0); // 0..1 интенсивность дождя
  const [livePower, setLivePower] = useState({
    fixed: 0,
    tracker: 0,
    trackerConsW: 0,
  });

  const site: SiteConfig = useMemo(() => {
    const preset = CLOUD_PRESETS.find((p) => p.key === cloudPreset) ?? CLOUD_PRESETS[0];
    return {
      latitudeDeg: latitude,
      dayOfYear,
      airTempC,
      cloudiness: preset.cloudiness,
    };
  }, [latitude, dayOfYear, airTempC, cloudPreset]);
  const day = useMemo(() => simulateDay(site), [site]);

  hourRef.current = hour;

  useEffect(() => {
    if (!mountRef.current) return;
    const handles = createScene(mountRef.current, {
      site,
      onFrame: (frame: LiveFrame) => {
        setLivePower((prev) =>
          Math.abs(prev.fixed - frame.fixedPowerFrac) > 0.005 ||
          Math.abs(prev.tracker - frame.trackerPowerFrac) > 0.005 ||
          Math.abs(prev.trackerConsW - frame.trackerConsumptionW) > 0.05
            ? {
                fixed: frame.fixedPowerFrac,
                tracker: frame.trackerPowerFrac,
                trackerConsW: frame.trackerConsumptionW,
              }
            : prev
        );
      },
    });
    sceneRef.current = handles;
    return () => {
      handles.dispose();
      sceneRef.current = null;
    };
  }, [site.latitudeDeg, site.dayOfYear]);

  useEffect(() => {
    const sun = sunPosition(hourRef.current, site);
    sceneRef.current?.setHour(hourRef.current);
    sceneRef.current?.setWeather({ clouds: site.cloudiness, rain });
    sceneRef.current?.update(sun);
  }, [hour, site, rain]);

  useEffect(() => {
    if (!playing) return;
    const TICK_MS = 200; // шаг реального времени
    // 1× = 1 сек симуляции = 5 минутам жизни; speed - множитель.
    const simSecondsPerTick = (TICK_MS / 1000) * speed;
    const simHoursPerTick = (simSecondsPerTick * 300) / 3600; // 300 сек жизни за 1 сек симуляции
    const id = window.setInterval(() => {
      setHour((h) => (h + simHoursPerTick) % 24);
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [playing, speed]);

  const sun = sunPosition(hour, site);
  const sunAltDeg = (sun.altitude * 180) / Math.PI;
  const isDay = sun.altitude > 0;
  const fixedW = livePower.fixed * MAX_PANEL_W;
  const trackerW = livePower.tracker * MAX_PANEL_W;
  const nowFixedKwh = (day.fixedEnergy * MAX_PANEL_W) / 1000;
  const nowTrackerKwh = (day.trackerEnergy * MAX_PANEL_W) / 1000;
  const nowConsKwh = day.trackerConsumptionWh;
  const currentClouds = cloudinessAt(hour, site);

  // Живой заряд накопителей: интегрируем от 09:00 с начального 35%.
  const batteryLive = useMemo(() => {
    const START = 0.35;
    const integrate = (powerArr: number[], consArr: number[] | null) => {
      let c = START;
      for (let i = 0; i < day.hours.length; i++) {
        if (day.hours[i] >= hour) break;
        const gen = (powerArr[i] * MAX_PANEL_W * 0.1) / BATTERY_WH;
        const use = consArr ? ((consArr[i] * 0.1) / BATTERY_WH) : 0;
        c = Math.min(1, Math.max(0, c + gen - use));
      }
      return c;
    };
    return {
      fixed: integrate(day.fixedPower, null),
      tracker: integrate(day.trackerPower, day.trackerConsumption),
    };
  }, [day, hour]);

  const liveConsW = isDay ? livePower.trackerConsW : ARDUINO_W;

  const monthName = (d: number) =>
    new Date(2024, 0, d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

  const currentMonth = ALMETEVSK_MONTHS.find(
    (m) => Math.abs(m.dayOfYear - dayOfYear) <= 15
  ) ?? ALMETEVSK_MONTHS[0];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <a
              href="#/"
              className="w-10 h-10 rounded-xl border border-slate-800 bg-slate-900 flex items-center justify-center hover:bg-slate-800 transition-colors"
              aria-label="На главную"
            >
              <Home className="w-5 h-5 text-slate-400" />
            </a>
            <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center">
              <SunIcon className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h1 className="font-semibold text-lg leading-tight">SolarModel3D · Симуляция</h1>
              <p className="text-xs text-slate-400">Статичная панель против динамичной панели на Arduino</p>
            </div>
          </div>
          <div className="hidden md:flex items-center gap-2 text-sm text-slate-300 bg-slate-900 border border-slate-800 rounded-full px-4 py-1.5">
            <Zap className="w-4 h-4 text-amber-400" />
            Выигрыш динамичной панели: <span className="font-semibold text-emerald-400">+{day.gainPct.toFixed(0)}%</span>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Hero: 3D + панель показателей */}
        <section className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl overflow-hidden border border-slate-800 bg-slate-900 relative min-h-[420px]">
            <div ref={mountRef} className="absolute inset-0" />
            {/* Оверлей времени */}
            <div className="absolute top-4 left-4 bg-slate-950/70 backdrop-blur rounded-xl px-4 py-2 border border-slate-800">
              <div className="text-2xl font-semibold tabular-nums">{formatHour(hour)}</div>
              <div className="text-xs text-slate-400">
                {isDay
                  ? `Солнце: ${sunAltDeg.toFixed(0)}°`
                  : 'Ночь'}
              </div>
              <div className="text-xs text-slate-300 flex items-center gap-1.5 mt-0.5">
                <CloudSun className="w-3.5 h-3.5 text-sky-400" />
                {rain > 0
                  ? 'Осадки'
                  : currentClouds < 0.2
                    ? 'Ясно'
                    : currentClouds < 0.55
                      ? 'Переменная облачность'
                      : 'Постоянная облачность'}
                {rain === 0 && ` · ${(currentClouds * 100).toFixed(0)}%`}
              </div>
            </div>
            {/* Легенда панелей */}
            <div className="absolute bottom-4 left-4 space-y-1.5 text-xs">
              <div className="flex items-center gap-2 bg-slate-950/70 backdrop-blur rounded-lg px-3 py-1.5 border border-slate-800">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                Статичная панель — {fixedW.toFixed(0)} Вт
              </div>
              <div className="flex items-center gap-2 bg-slate-950/70 backdrop-blur rounded-lg px-3 py-1.5 border border-slate-800">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                Динамичная панель на Arduino — {trackerW.toFixed(0)} Вт
              </div>
            </div>
          </div>

          {/* Панель показателей */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 flex flex-col gap-5">
            <div className="flex items-center justify-between">
              <h2 className="font-medium flex items-center gap-2">
                <Gauge className="w-4 h-4 text-amber-400" /> Выработка сейчас
              </h2>
              <span className="text-xs text-slate-400">панель {MAX_PANEL_W} Вт</span>
            </div>

            <PowerBar label="Статичная панель" watts={fixedW} color="amber" />
            <PowerBar label="Динамичная панель (2 мотора + Arduino)" watts={trackerW} color="emerald" />

            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-4">
              <div className="flex items-center gap-2 text-emerald-400 text-sm font-medium">
                <TrendingUp className="w-4 h-4" /> Прирост за день
              </div>
              <div className="mt-1 text-3xl font-semibold text-emerald-300">
                +{day.gainPct.toFixed(1)}%
              </div>
              <div className="text-xs text-slate-400 mt-1">
                {nowTrackerKwh.toFixed(2)} кВт·ч против {nowFixedKwh.toFixed(2)} кВт·ч за сутки
              </div>
              <div className="text-xs text-amber-400/90 mt-1">
                минус {nowConsKwh.toFixed(3)} кВт·ч на моторы и Arduino → чистый прирост +{day.netGainPct.toFixed(1)}%
              </div>
            </div>

            {/* Накопители энергии */}
            <div className="space-y-3">
              <h3 className="text-sm font-medium flex items-center gap-2 text-slate-200">
                <BatteryCharging className="w-4 h-4 text-amber-400" /> Накопители
                <span className="text-xs font-normal text-slate-500">{BATTERY_WH} Вт·ч</span>
              </h3>
              <BatteryGauge
                label="Статичная панель"
                chargeFrac={batteryLive.fixed}
                wattsIn={fixedW}
                wattsOut={0}
                dayInKwh={day.fixedEnergy}
                dayOutKwh={0}
                color="amber"
              />
              <BatteryGauge
                label="Динамичная панель (2 мотора + Arduino)"
                chargeFrac={batteryLive.tracker}
                wattsIn={trackerW}
                wattsOut={liveConsW}
                dayInKwh={day.trackerEnergy}
                dayOutKwh={day.trackerConsumptionWh}
                color="emerald"
              />
              <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                <span className="rounded-md bg-slate-800/70 px-2 py-1">
                  Arduino: {ARDUINO_W.toFixed(2)} Вт (круглосуточно)
                </span>
                <span className="rounded-md bg-slate-800/70 px-2 py-1">
                  Мотор азимута: до {AZIMUTH_MOTOR_W.toFixed(0)} Вт
                </span>
                <span className="rounded-md bg-slate-800/70 px-2 py-1">
                  Мотор высоты: до {ELEVATION_MOTOR_W.toFixed(0)} Вт
                </span>
                <span className="rounded-md bg-slate-800/70 px-2 py-1">
                  Расход динамичной панели сейчас: {liveConsW.toFixed(2)} Вт
                </span>
              </div>
            </div>

            {/* Управление временем */}
            <div className="space-y-3 mt-auto">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setPlaying((p) => !p)}
                  className="w-10 h-10 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center hover:bg-amber-300 transition-colors"
                  aria-label={playing ? 'Пауза' : 'Играть'}
                >
                  {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={24}
                  step={0.05}
                  value={hour}
                  onChange={(e) => setHour(parseFloat(e.target.value))}
                  className="flex-1 accent-amber-400"
                  aria-label="Время суток"
                />
              </div>
              <div>
                <div className="flex justify-between text-xs text-slate-400 mb-1">
                  <span>Скорость времени (1 сек = 5 мин жизни на 1×)</span>
                  <span>{speed}× (1 с = {speed * 5} мин)</span>
                </div>
                <div className="flex gap-1.5">
                  {[0.25, 0.5, 1, 2, 4, 8].map((s) => (
                    <button
                      key={s}
                      onClick={() => setSpeed(s)}
                      className={`flex-1 text-xs rounded-lg py-1.5 border transition-colors ${
                        speed === s
                          ? 'bg-amber-400/15 border-amber-400/50 text-amber-300'
                          : 'border-slate-700 text-slate-400 hover:border-slate-500'
                      }`}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-500 mt-1.5">
                  На 1× сутки симуляции идут ~4,8 часа реального времени; есть и замедление, и ускорение
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* График + настройки */}
        <section className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900 p-5">
            <h2 className="font-medium flex items-center gap-2 mb-4">
              <BarChart3 className="w-4 h-4 text-amber-400" /> Мощность в течение суток
            </h2>
            <PowerChart day={day} currentHour={hour} />
            <div className="flex gap-5 text-xs text-slate-400 mt-2">
              <span className="flex items-center gap-2">
                <span className="w-6 h-0.5 bg-amber-500 inline-block" /> статичная панель
              </span>
              <span className="flex items-center gap-2">
                <span className="w-6 h-0.5 bg-emerald-500 inline-block" /> динамичная панель
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-5">
            <h2 className="font-medium flex items-center gap-2">
              <MapPin className="w-4 h-4 text-amber-400" /> Условия
            </h2>
              <label className="block">
                <div className="flex justify-between text-sm mb-1.5">
                  <span className="text-slate-300">Широта</span>
                  <span className="font-medium tabular-nums">{latitude.toFixed(1)}°</span>
                </div>
              <input
                type="range"
                min={0}
                max={66}
                step={0.1}
                value={latitude}
                onChange={(e) => setLatitude(parseFloat(e.target.value))}
                className="w-full accent-amber-400"
              />
              <p className="text-xs text-slate-500 mt-1">
                0° — экватор, 66° — полярный круг. Альметьевск: 54,9°. Чем выше солнце, тем больше выработка
              </p>
            </label>
            <label className="block">
              <div className="flex justify-between text-sm mb-1.5">
                <span className="text-slate-300">Дата</span>
                <span className="font-medium tabular-nums">{monthName(dayOfYear)}</span>
              </div>
              <input
                type="range"
                min={1}
                max={365}
                step={1}
                value={dayOfYear}
                onChange={(e) => setDayOfYear(parseInt(e.target.value))}
                className="w-full accent-amber-400"
              />
            </label>
            <label className="block">
              <div className="flex justify-between text-sm mb-1.5">
                <span className="text-slate-300">Температура воздуха</span>
                <span className="font-medium tabular-nums">{airTempC}°C</span>
              </div>
              <input
                type="range"
                min={-40}
                max={45}
                step={1}
                value={airTempC}
                onChange={(e) => setAirTempC(parseInt(e.target.value))}
                className="w-full accent-amber-400"
              />
              <p className="text-xs text-slate-500 mt-1">
                Температура воздуха. На солнце фотоэлементы прогреваются до ~{day.avgCellTempC.toFixed(0)}°C
                (воздух + до 30°C прямым излучением): жарче 25°C — КПД падает на 0,4% за градус
              </p>
            </label>
            <div>
              <div className="text-sm text-slate-300 mb-1.5">Погода</div>
              <div className="grid grid-cols-3 gap-1.5">
                {CLOUD_PRESETS.map((p) => (
                  <button
                    key={p.key}
                    onClick={() => {
                      setCloudPreset(p.key);
                      setRain(0);
                    }}
                    className={`text-xs rounded-lg py-2 px-2 border transition-colors ${
                      cloudPreset === p.key && rain === 0
                        ? 'bg-amber-400/15 border-amber-400/50 text-amber-300'
                        : 'border-slate-700 text-slate-400 hover:border-slate-500'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                <button
                  onClick={() => {
                    setCloudPreset('overcast');
                    setRain(0.6);
                  }}
                  className={`text-xs rounded-lg py-2 px-2 border transition-colors ${
                    rain > 0
                      ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
                      : 'border-slate-700 text-slate-400 hover:border-slate-500'
                  }`}
                >
                  Осадки
                </button>
                <button
                  onClick={() => {
                    setCloudPreset('clear');
                    setRain(0);
                  }}
                  className={`text-xs rounded-lg py-2 px-2 border transition-colors ${
                    cloudPreset === 'clear' && rain === 0
                      ? 'bg-amber-400/15 border-amber-400/50 text-amber-300'
                      : 'border-slate-700 text-slate-400 hover:border-slate-500'
                  }`}
                >
                  Ясно (сброс)
                </button>
              </div>
              <p className="text-xs text-slate-500 mt-1.5">
                Облачность и осадки видны в сцене и снижают выработку; при дожде прямые лучи почти исчезают.
                В Альметьевске в среднем около {currentMonth?.sunnyDays ?? 0} солнечных дней в {monthName(dayOfYear).split(' ')[1]?.toLowerCase() || 'месяц'}
              </p>
            </div>
            <button
              onClick={() => {
                setLatitude(DEFAULT_CITY.latitudeDeg);
                setDayOfYear(ALMETEVSK_MONTHS[6].dayOfYear);
                setAirTempC(ALMETEVSK_MONTHS[6].airTempC);
                setCloudPreset('clear');
                setRain(0);
                setHour(9);
                setSpeed(1);
              }}
              className="w-full text-sm border border-slate-700 rounded-xl py-2.5 flex items-center justify-center gap-2 hover:bg-slate-800 transition-colors"
            >
              <RotateCcw className="w-4 h-4" /> Сбросить условия
            </button>
          </div>
        </section>

        {/* Сценарии-исходы */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 overflow-x-auto">
          <h2 className="font-medium flex items-center gap-2 mb-4">
            <Layers className="w-4 h-4 text-amber-400" /> Готовые сценарии — все 12 месяцев Альметьевска
          </h2>
          <p className="text-xs text-slate-500 -mt-2 mb-3">
            Температура ячеек — средняя за световой день: воздух + нагрев солнцем (до +30°C на ясном небе)
          </p>
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-slate-800">
                <th className="pb-2 pr-4 font-medium">Сценарий</th>
                <th className="pb-2 pr-4 font-medium">Погода</th>
                <th className="pb-2 pr-4 font-medium">Ячейки</th>
                <th className="pb-2 pr-4 font-medium text-right">Статичная</th>
                <th className="pb-2 pr-4 font-medium text-right">Динамичная</th>
                <th className="pb-2 pr-4 font-medium text-right">Расход</th>
                <th className="pb-2 font-medium text-right">Чистый выигрыш</th>
              </tr>
            </thead>
            <tbody>
              {SCENARIOS.map((s) => {
                const r = runScenario(s);
                return (
                  <tr
                    key={r.key}
                    className="border-b border-slate-800/50 hover:bg-slate-800/30 transition-colors cursor-pointer"
                onClick={() => {
                  setLatitude(r.site.latitudeDeg);
                  setDayOfYear(r.site.dayOfYear);
                  setAirTempC(r.site.airTempC);
                  const p = CLOUD_PRESETS.reduce((best, cur) =>
                    Math.abs(cur.cloudiness - r.site.cloudiness) < Math.abs(best.cloudiness - r.site.cloudiness) ? cur : best
                  );
                  setCloudPreset(p.key);
                }}
                  >
                    <td className="py-2.5 pr-4 text-slate-200">{r.label}</td>
                    <td className="py-2.5 pr-4 text-slate-400">
                      {CLOUD_PRESETS.reduce((best, cur) =>
                        Math.abs(cur.cloudiness - r.site.cloudiness) < Math.abs(best.cloudiness - r.site.cloudiness) ? cur : best
                      ).label}, {r.site.airTempC}°C
                    </td>
                    <td className="py-2.5 pr-4 text-slate-400 tabular-nums" title="Средняя температура фотоэлементов за световой день: воздух + нагрев солнцем">
                      ~{r.avgCellTempC.toFixed(0)}°C
                    </td>
                    <td className="py-2.5 pr-4 text-right tabular-nums text-amber-300">{r.fixedKwh.toFixed(2)} кВт·ч</td>
                    <td className="py-2.5 pr-4 text-right tabular-nums text-emerald-300">{r.trackerKwh.toFixed(2)} кВт·ч</td>
                    <td className="py-2.5 pr-4 text-right tabular-nums text-rose-300/90">−{r.trackerConsKwh.toFixed(3)} кВт·ч</td>
                    <td className="py-2.5 text-right tabular-nums font-semibold text-emerald-300">+{r.netGainPct.toFixed(0)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-xs text-slate-500 mt-3">
            Нажмите на строку, чтобы загрузить сценарий в симуляцию. Чистый выигрыш — после вычета расхода динамичной панели и КПД батарей.
          </p>
        </section>

        {/* Экономика: материалы и окупаемость */}
        <EconomicsSection />

        {/* Объяснение принципа */}
        <section className="grid md:grid-cols-2 xl:grid-cols-4 gap-6">
          <InfoCard
            icon={<SunIcon className="w-5 h-5 text-amber-400" />}
            title="Статичная панель"
            text="Лежит горизонтально и встречает солнце под углом. Максимум — только в полдень, утром и вечером косые лучи теряют до 60–80% мощности (закон косинуса)."
          />
          <InfoCard
            icon={<ChevronsLeftRight className="w-5 h-5 text-emerald-400" />}
            title="Динамичная панель: два мотора"
            text="Первый мотор поворачивает панель за солнцем по горизонтали (азимут, восток→запад), второй наклоняет её по высоте. Нормаль панели всегда смотрит точно на солнце."
          />
          <InfoCard
            icon={<Zap className="w-5 h-5 text-amber-400" />}
            title="Arduino + 4 датчика"
            text="Четыре фоторезистора (LDR) сравнивают освещённость по сторонам. Arduino читает их через аналоговые входы и поворачивает моторы, пока показания не выровняются — панель «ловит» максимум света."
          />
          <InfoCard
            icon={<BatteryCharging className="w-5 h-5 text-emerald-400" />}
            title="Накопитель энергии"
            text="Аккумулятор у каждой панели запасает выработку. Динамичная панель тратит часть энергии на Arduino (0,25 Вт круглосуточно) и моторы (до 5 Вт при слежении) — в блоке «Накопители» видно, как это уменьшает чистый выигрыш."
          />
        </section>
      </main>

      <footer className="border-t border-slate-800 mt-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 text-xs text-slate-500">
          Учебная симуляция: модель учитывает облачность, нагрев ячеек, расход динамичной панели и КПД батарей; точные данные зависят от реальных условий.
        </div>
      </footer>
    </div>
  );
}

function PowerBar({
  label,
  watts,
  color,
}: {
  label: string;
  watts: number;
  color: 'amber' | 'emerald';
}) {
  const pct = Math.min(100, (watts / MAX_PANEL_W) * 100);
  const barColor = color === 'amber' ? 'bg-amber-400' : 'bg-emerald-400';
  return (
    <div>
      <div className="flex justify-between text-sm mb-1">
        <span className="text-slate-300">{label}</span>
        <span className="font-semibold tabular-nums">{watts.toFixed(0)} Вт</span>
      </div>
      <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
        <div
          className={`h-full rounded-full ${barColor} transition-[width] duration-150`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function EconomicsSection() {
  const pb = paybackAlmetevsk();
  const fmtRub = (n: number) => n.toLocaleString('ru-RU') + ' ₽';
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
      <h2 className="font-medium flex items-center gap-2 mb-1">
        <Wallet className="w-4 h-4 text-amber-400" /> Затраты на материалы и окупаемость
      </h2>
      <p className="text-xs text-slate-500 mb-4">
        Средние рыночные цены (руб., 2026). Окупаемость — по типовому году Альметьевска (все 12 месяцев
        со средней температурой и облачностью) и тарифу {ELECTRICITY_RUB_PER_KWH} ₽/кВт·ч.
      </p>
      <div className="grid md:grid-cols-2 gap-5">
        <div>
          <h3 className="text-sm font-medium text-slate-300 mb-2">
            Статичная панель — {fmtRub(totalCost(FIXED_COST_ITEMS))}
          </h3>
          <ul className="space-y-1.5 text-sm">
            {FIXED_COST_ITEMS.map((i) => (
              <li key={i.key} className="flex justify-between gap-3 border-b border-slate-800/50 pb-1.5">
                <span className="text-slate-400">{i.label} <span className="text-slate-600">{i.note}</span></span>
                <span className="tabular-nums text-slate-200">{fmtRub(i.priceRub)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 rounded-xl bg-amber-400/10 border border-amber-400/25 p-3 text-sm">
            Окупаемость: <span className="font-semibold text-amber-300">
              {pb.fixedYears ? `${pb.fixedYears.toFixed(1)} лет` : 'не окупается'}
            </span>
            <span className="text-slate-400 text-xs"> · {pb.yearFixedKwh.toFixed(0)} кВт·ч чистыми за год</span>
          </div>
        </div>
        <div>
          <h3 className="text-sm font-medium text-slate-300 mb-2">
            Динамичная панель (2 мотора + Arduino) — {fmtRub(totalCost(TRACKER_COST_ITEMS))}
          </h3>
          <ul className="space-y-1.5 text-sm">
            {TRACKER_COST_ITEMS.map((i) => (
              <li key={i.key} className="flex justify-between gap-3 border-b border-slate-800/50 pb-1.5">
                <span className="text-slate-400">{i.label} <span className="text-slate-600">{i.note}</span></span>
                <span className="tabular-nums text-slate-200">{fmtRub(i.priceRub)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3 text-sm">
            Окупаемость: <span className="font-semibold text-emerald-300">
              {pb.trackerYears ? `${pb.trackerYears.toFixed(1)} лет` : 'не окупается'}
            </span>
            <span className="text-slate-400 text-xs"> · {pb.yearTrackerNetKwh.toFixed(0)} кВт·ч чистыми за год</span>
          </div>
        </div>
      </div>
      <p className="text-xs text-slate-500 mt-4">
        Динамичная панель стоит дороже и даёт больше энергии — сравните сроки окупаемости обоих вариантов. Цены
        ориентировочные: реальные зависят от поставщика и объёма закупки.
      </p>
    </section>
  );}

function InfoCard({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
      <div className="w-10 h-10 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mb-3">
        {icon}
      </div>
      <h3 className="font-medium mb-1.5">{title}</h3>
      <p className="text-sm text-slate-400 leading-relaxed">{text}</p>
    </div>
  );
}
