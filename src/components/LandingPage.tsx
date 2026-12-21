import { useEffect, useMemo, useState } from 'react';
import {
  Sun as SunIcon,
  Play,
  ChevronsLeftRight,
  BatteryCharging,
  CloudSun,
  Thermometer,
  Layers,
  TrendingUp,
  ArrowRight,
} from 'lucide-react';
import { CLOUD_PRESETS, SCENARIOS, runScenario } from '@/solar/sun';

export default function LandingPage() {
  const scenarios = useMemo(() => SCENARIOS.map(runScenario), []);
  const bestNet = Math.max(...scenarios.map((s) => s.netGainPct));
  const worstNet = Math.min(...scenarios.map((s) => s.netGainPct));
  const [previewIdx, setPreviewIdx] = useState(0);
  const [previewGain, setPreviewGain] = useState(scenarios[0].netGainPct);

  useEffect(() => {
    const id = window.setInterval(() => {
      setPreviewIdx((i) => (i + 1) % scenarios.length);
      setPreviewGain(scenarios[(previewIdx + 1) % scenarios.length].netGainPct);
    }, 2600);
    return () => window.clearInterval(id);
  }, [scenarios, previewIdx]);

  const active = scenarios[previewIdx];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center">
              <SunIcon className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h1 className="font-semibold text-lg leading-tight">SolarModel3D</h1>
              <p className="text-xs text-slate-400">Симулятор динамичной солнечной панели на Arduino — Альметьевск</p>
            </div>
          </div>
          <a
            href="#/sim"
            className="bg-amber-400 text-slate-950 font-medium text-sm rounded-xl px-4 py-2.5 flex items-center gap-2 hover:bg-amber-300 transition-colors"
          >
            <Play className="w-4 h-4" /> Открыть симуляцию
          </a>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-12">
        {/* Hero */}
        <section className="grid lg:grid-cols-2 gap-10 items-center">
          <div>
            <p className="text-amber-400 text-sm font-medium mb-3">Интерактивная 3D-демонстрация</p>
            <h2 className="text-3xl sm:text-4xl font-semibold leading-tight mb-4">
              Насколько больше энергии даёт панель,{' '}
              <span className="text-amber-400">следящая за солнцем?</span>
            </h2>
            <p className="text-slate-400 leading-relaxed mb-6">
              Двойная ось с моторами и Arduino против неподвижной панели: моделируется путь солнца,
              погода, нагрев ячеек, расход на электронику и заряд накопителей. Все 12 месяцев Альметьевска:
              меняйте широту, дату и
              погоду — и сравнивайте исходы.
            </p>
            <div className="flex flex-wrap gap-3">
              <a
                href="#/sim"
                className="bg-amber-400 text-slate-950 font-medium rounded-xl px-5 py-3 flex items-center gap-2 hover:bg-amber-300 transition-colors"
              >
                Запустить симуляцию <ArrowRight className="w-4 h-4" />
              </a>
              <a
                href="#outcomes"
                className="border border-slate-700 rounded-xl px-5 py-3 flex items-center gap-2 hover:bg-slate-800 transition-colors"
              >
                <Layers className="w-4 h-4" /> Готовые сценарии
              </a>
            </div>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6">
            <div className="text-xs text-slate-500 uppercase tracking-wide mb-2">
              Пример исхода
            </div>
            <div className="text-lg font-medium mb-1">{active.label}</div>
            <div className="flex items-baseline gap-2 mb-4">
              <TrendingUp className="w-5 h-5 text-emerald-400" />
              <span className="text-5xl font-semibold text-emerald-300 tabular-nums">
                +{previewGain.toFixed(0)}%
              </span>
              <span className="text-slate-400 text-sm">чистой энергии у динамичной панели</span>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3">
                <div className="text-slate-500 text-xs mb-1">Статичная панель</div>
                <div className="font-semibold text-amber-300 tabular-nums">
                  {active.fixedKwh.toFixed(2)} кВт·ч
                </div>
              </div>
              <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3">
                <div className="text-slate-500 text-xs mb-1">Динамичная панель (чистыми)</div>
                <div className="font-semibold text-emerald-300 tabular-nums">
                  {active.trackerKwh.toFixed(2)} кВт·ч
                </div>
              </div>
            </div>
            <div className="mt-3 h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-400 transition-all duration-700"
                style={{ width: `${Math.min(100, Math.max(4, (previewGain / 80) * 100))}%` }}
              />
            </div>
          </div>
        </section>

        {/* Возможности */}
        <section id="outcomes" className="space-y-6">
          <h2 className="text-2xl font-semibold">Что внутри симулятора</h2>
          <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-5">
            <FeatureCard
              icon={<ChevronsLeftRight className="w-5 h-5 text-emerald-400" />}
              title="Двойная ось слежения"
              text="Два мотора наводят панель точно на солнце: азимут от восхода до заката и высота над горизонтом."
            />
            <FeatureCard
              icon={<CloudSun className="w-5 h-5 text-sky-400" />}
              title="Погода и облачность"
              text="Четыре погодных режима: тучи ослабляют прямые лучи, но рассеянный свет от облаков остаётся."
            />
            <FeatureCard
              icon={<Thermometer className="w-5 h-5 text-rose-400" />}
              title="Нагрев ячеек"
              text="На жаре панель теряет до 0,4% мощности на каждый градус выше 25°C — видно в реальном времени."
            />
            <FeatureCard
              icon={<BatteryCharging className="w-5 h-5 text-amber-400" />}
              title="Накопители и расход"
              text="Батарея у каждой панели; динамичная панель тратит часть энергии на Arduino и моторы — виден чистый выигрыш."
            />
          </div>

          {/* Сценарии */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5 overflow-x-auto">
            <h3 className="font-medium mb-4 flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" /> Разные исходы в разных условиях
            </h3>
            <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {scenarios.map((s) => (
                <div
                  key={s.key}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-4"
                >
                  <div className="text-sm text-slate-200 mb-2">{s.label}</div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-semibold text-emerald-300 tabular-nums">
                      +{s.netGainPct.toFixed(0)}%
                    </span>
                    <span className="text-xs text-slate-500">чистый выигрыш</span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1 tabular-nums">
                    {s.fixedKwh.toFixed(2)} → {s.trackerKwh.toFixed(2)} кВт·ч
                  </div>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-4">
              От +{worstNet.toFixed(0)}% до +{bestNet.toFixed(0)}% в зависимости от места, сезона и
              погоды. Полная таблица — в симуляторе.
            </p>
          </div>
        </section>

        {/* Принцип работы */}
        <section className="space-y-6">
          <h2 className="text-2xl font-semibold">Как это работает</h2>
          <div className="grid md:grid-cols-3 gap-5">
            <FeatureCard
              icon={<SunIcon className="w-5 h-5 text-amber-400" />}
              title="Закон косинуса"
              text="Мощность панели пропорциональна cos угла падения лучей. Неподвижная панель теряет до 60–80% мощности утром и вечером."
            />
            <FeatureCard
              icon={<ChevronsLeftRight className="w-5 h-5 text-emerald-400" />}
              title="Arduino + 4 датчика"
              text="Четыре фоторезистора сравнивают освещённость по сторонам; плата поворачивает моторы, пока показания не выровняются."
            />
            <FeatureCard
              icon={<TrendingUp className="w-5 h-5 text-emerald-400" />}
              title="Честный баланс"
              text="Симулятор вычитает расход динамичной панели и КПД батарей — итоговый прирост считается по чистой энергии."
            />
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-800 mt-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-wrap justify-between gap-3 text-xs text-slate-500">
          <span>Учебная симуляция: значения модельные, без учёта облачных теней и ветра.</span>
          <a href="#/sim" className="text-amber-400 hover:text-amber-300 transition-colors">
            Перейти к симуляции →
          </a>
        </div>
      </footer>
    </div>
  );
}

function FeatureCard({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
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
