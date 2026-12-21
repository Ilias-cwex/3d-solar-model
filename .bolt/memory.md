# Project memory

## Product intent & audience

- Interactive educational 3D simulator (Vite + React + TypeScript + Three.js) comparing energy output of a static solar panel vs. a dual-axis sun-tracking panel (2 motors + Arduino with LDR sensors).
- Goal: demonstrate tracking gain, with net gain accounting for tracker power consumption and per-panel battery storage.
- Site **SolarModel3D**; simulation page at route `#/sim` (hash routing). Deployed at **https://solar-panel-3d-model.bolt.host**; GitHub Pages deployment configured for **https://Ilias-cwex.github.io/3d-solar-model/** (repo `Ilias-cwex/3d-solar-model`, branch `main`).
- Audience: Russian-speaking, educational/demo (students, hobbyists, presentations). UI language: Russian.

## Brand personality & voice

- Educational, clear, engaging — "science demo" tone; concise explanatory Russian labels.

## Visual design & UX direction

- 3D centerpiece: side-by-side panels — static (latitude tilt, south) vs. tracker with pan/tilt motors, Arduino + four photoresistors. Sun path, day-night sky, ray arrows, cell brightness reflects output.
- "Alive" scene: orbit camera, shadows, clouds/rain in-scene, Almetyevsk backdrop with Tatneft building.
- **Terminology**: «трекер» renamed to «динамичная панель» site-wide; consumption shown with minus sign everywhere.
- **Weather modes**: «Ясно», «Переменная облачность», «Постоянная облачность», «Осадки» — in-scene and overlay; shows average sunny days per month for Almetyevsk for the selected month.
- **Monthly scenarios**: all 12 months of Almetyevsk, each with own temperature/cloudiness.
- **Cell temperature**: air temp + solar heating up to +30 °C; above 25 °C panel loses 0.4 % power per degree.
- Battery models at each panel base with glowing level indicator; overnight tracker battery drain visible.
- Live metrics per panel: power (W), daily total (kWh), battery %, inflow/outflow; dirty and net gain % for dynamic panel.
- **Daily power graph**: power grid, axis labels, adaptive time axis; mouse-wheel zoom to inspect a time of day, drag to pan, double-click resets.
- Controls: play/pause, time slider, speed 0.25×–8× (1 sim s = 5 real min at 1×); latitude 0–66° (no «Альметьевск» label; equator/polar hints), air temperature −40…+45 °C.
- Stack: three.js (sole extra package, justified by 3D), lucide-react, Tailwind, `@/` alias (global instructions in `.bolt/prompt`). Design/functionality must stay untouched during infra changes.

## Decisions, constraints & rationale

- Physics: sun position and panel normals in one scene coordinate system; azimuth 180°-flip bug fixed. Static panel at latitude tilt facing south; energy from cos of incidence angle.
- Energy model: 500 Wh battery per panel; tracker consumption = Arduino 0.25 W + motors (azimuth ≤3 W, elevation ≤2 W) proportional to rotation speed; subtracted from battery and net gain.
- **Economics**: payback bug fixed (all 12 months with actual day counts). Result: static ~13.7 years, dynamic ~11.0 years (374 vs 586 kWh/yr at 7 ₽/kWh); material costs updated to 2026 market prices.
- **GitHub Pages deployment**: Vite `base: '/3d-solar-model/'`; GitHub Actions workflow at `.github/workflows/deploy.yml` — on push to `main` (plus manual trigger), `npm ci` → `npm run build` → publish `dist` via Actions; minimal permissions (`contents: read`, `pages: write`, `id-token: write`), concurrency group to avoid clashing deploys. Hash routing means no extra router config needed; `.../3d-solar-model/#/sim` works. Yandex verification file included in build. User must enable Settings → Pages → Source: GitHub Actions and push code themselves (no connected GitHub account from this environment).
- Build and TypeScript checks kept green after changes.

## Open questions & assumptions

- No backend/persistence; fully client-side simulation.
- Motor/Arduino consumption values are illustrative; battery model ignores charge/discharge efficiency losses.
- Weather simplified; clear-sky baseline with overlay effects.
- Default slider ranges may need pedagogical tuning.
- GitHub Pages URL unverified until user pushes code and enables Actions-based Pages.