import * as THREE from 'three';
import type { PanelState, SiteConfig, SunPosition } from '@/solar/sun';
import {
  cellTemperatureC,
  cloudinessAt,
  fixedPanelAt,
  panelPowerIrradiance,
  trackerPanel,
  trackerConsumptionW,
} from '@/solar/sun';

export interface LiveFrame {
  fixedPowerFrac: number;
  trackerPowerFrac: number;
  trackerConsumptionW: number;
  trackerAzimuth: number;
  trackerAltitude: number;
}

export interface SceneHandles {
  dispose(): void;
  update(sun: SunPosition): void;
  setHour(h: number): void;
  setWeather(weather: { clouds: number; rain: number }): void;
}

const GROUND_SIZE = 30;

// Вектор мира: X = восток, Y = вверх, Z = юг.
// В sun.ts азимут: 0 = север, PI/2 = восток, PI = юг.
function dirFromAngles(altitude: number, azimuth: number): THREE.Vector3 {
  const azFromNorthCW = azimuth;
  // восток +X при азимуте PI/2, юг +Z при PI:
  const x = Math.cos(altitude) * Math.sin(azFromNorthCW);
  const z = -Math.cos(altitude) * Math.cos(azFromNorthCW);
  return new THREE.Vector3(x, Math.sin(altitude), z).normalize();
}

// Позиция солнца на очень большом радиусе.
function sunVector(sun: SunPosition, radius: number): THREE.Vector3 {
  return dirFromAngles(sun.altitude, sun.azimuth).multiplyScalar(radius);
}

function clampPower(p: number): number {
  return Math.max(0, Math.min(1, p));
}

// Готовые сценарии живут в sun.ts; здесь — модель Альметьевска.
const MAX_PANEL_W_SIM = 320; // Вт, синхронно с SolarSimulator

interface CityBuilding {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  color: string;
  roof?: string;
  label?: 'tatneft' | 'church' | 'pipe';
}

// Упрощённый «Альметьевск»: офис «Татнефти» (высотка), труба ТАНЕКО,
// жилые дома, школы, церкви и деревья.
const CITY_BUILDINGS: CityBuilding[] = [
  { x: 0, z: -26, w: 5.5, d: 3.2, h: 7.5, color: '#2e3f55', label: 'tatneft' },
  { x: -8, z: -24, w: 3, d: 2.4, h: 3.6, color: '#8a6d4f' },
  { x: 8, z: -24, w: 3.2, d: 2.6, h: 3.2, color: '#9c805f' },
  { x: -15, z: -21, w: 4, d: 2.8, h: 5.2, color: '#6e7f91' },
  { x: 15, z: -21, w: 4, d: 2.8, h: 4.4, color: '#7d8fa2' },
  { x: -22, z: -14, w: 3, d: 3, h: 2.8, color: '#a3866a', label: 'church' },
  { x: 22, z: -14, w: 2.6, d: 2.6, h: 9, color: '#5a6570', label: 'pipe' },
  { x: -18, z: -6, w: 4.4, d: 2.2, h: 3.4, color: '#8f9ea9' },
  { x: 18, z: -6, w: 4.4, d: 2.2, h: 3.8, color: '#96a5b0' },
];

const CITY_TREES: Array<[number, number, number]> = [
  [-10, -18, 1.1], [-12, -15, 0.9], [10, -18, 1], [-20, -10, 1.2],
  [20, -10, 0.95], [-25, -4, 1], [25, -4, 1.15], [-9, 8, 0.85],
  [9, 8, 0.9], [-13, 12, 1.05], [13, 12, 0.95], [0, -16, 1.2],
];

export function createScene(
  container: HTMLElement,
  opts: {
    site: SiteConfig;
    onFrame?: (frame: LiveFrame) => void;
  } = { site: { latitudeDeg: 55, dayOfYear: 172, airTempC: 25, cloudiness: 0.15 } }
): SceneHandles {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#c8e0f4');
  const fog = new THREE.Fog('#c8e0f4', 45, 160);
  scene.fog = fog;

  const camera = new THREE.PerspectiveCamera(
    45,
    container.clientWidth / Math.max(1, container.clientHeight),
    0.1,
    400
  );
  // Орбитальная камера: сферические координаты вокруг центра сцены.
  const orbit = {
    theta: 0.65,
    phi: 1.12,
    radius: 22,
    target: new THREE.Vector3(0, 1.5, 0),
  };
  function applyCamera() {
    orbit.phi = Math.max(0.15, Math.min(Math.PI / 2 - 0.02, orbit.phi));
    orbit.radius = Math.max(4, Math.min(60, orbit.radius));
    camera.position.set(
      orbit.target.x + orbit.radius * Math.sin(orbit.phi) * Math.sin(orbit.theta),
      orbit.target.y + orbit.radius * Math.cos(orbit.phi),
      orbit.target.z + orbit.radius * Math.sin(orbit.phi) * Math.cos(orbit.theta)
    );
    camera.lookAt(orbit.target);
  }
  applyCamera();

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  container.appendChild(renderer.domElement);

  // --- Управление камерой (мышь/тач): drag - вращение, wheel/pinch - зум ---
  let pointerDown = false;
  let lastX = 0;
  let lastY = 0;
  let pinchDist = 0;
  const dom = renderer.domElement;
  dom.style.touchAction = 'none';
  dom.style.cursor = 'grab';

  const onPointerDown = (e: PointerEvent) => {
    pointerDown = true;
    lastX = e.clientX;
    lastY = e.clientY;
    dom.style.cursor = 'grabbing';
    dom.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!pointerDown) return;
    orbit.theta -= (e.clientX - lastX) * 0.006;
    orbit.phi -= (e.clientY - lastY) * 0.006;
    lastX = e.clientX;
    lastY = e.clientY;
    applyCamera();
  };
  const onPointerUp = (e: PointerEvent) => {
    pointerDown = false;
    dom.style.cursor = 'grab';
    if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId);
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    orbit.radius *= 1 + Math.sign(e.deltaY) * 0.1;
    applyCamera();
  };
  const onTouchMove = (e: TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (pinchDist > 0) {
        orbit.radius *= pinchDist / dist;
        applyCamera();
      }
      pinchDist = dist;
    }
  };
  const onTouchEnd = () => {
    pinchDist = 0;
  };
  dom.addEventListener('pointerdown', onPointerDown);
  dom.addEventListener('pointermove', onPointerMove);
  dom.addEventListener('pointerup', onPointerUp);
  dom.addEventListener('pointercancel', onPointerUp);
  dom.addEventListener('wheel', onWheel, { passive: false });
  dom.addEventListener('touchmove', onTouchMove, { passive: true });
  dom.addEventListener('touchend', onTouchEnd);

  // --- Свет ---
  const ambient = new THREE.HemisphereLight('#ffffff', '#3f5e3f', 0.7);
  scene.add(ambient);

  const sunLight = new THREE.DirectionalLight('#fff2d9', 2.2);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  const shadowCam = sunLight.shadow.camera as THREE.OrthographicCamera;
  shadowCam.left = -30;
  shadowCam.right = 30;
  shadowCam.top = 30;
  shadowCam.bottom = -30;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 300;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // --- Земля ---
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(GROUND_SIZE, 48),
    new THREE.MeshStandardMaterial({ color: '#4f7a3d', roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // --- Город Альметьевск на фоне (дома, офис «Татнефти», труба, церкви) ---
  const cityGroup = new THREE.Group();

  const windowTex = (() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 6; col++) {
        const lit = Math.random() > 0.25;
        ctx.fillStyle = lit ? 'rgba(70,90,110,0.9)' : 'rgba(30,40,55,0.95)';
        ctx.fillRect(8 + col * 20, 8 + row * 15, 12, 8);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  })();

  const makeBuilding = (b: CityBuilding) => {
    const g = new THREE.Group();
    g.position.set(b.x, 0, b.z);
    const mat = new THREE.MeshStandardMaterial({
      color: b.color,
      roughness: 0.8,
      map: b.label === 'pipe' ? undefined : windowTex.clone(),
    });
    if (mat.map) {
      mat.map.repeat.set(Math.max(1, b.w / 3), Math.max(1, b.h / 3));
      mat.map.needsUpdate = true;
    }
    const body = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mat);
    body.position.y = b.h / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    if (b.label === 'tatneft') {
      // Офис «Татнефти»: зелёная крыша-козырёк + вывеска.
      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(b.w + 0.6, 0.3, b.d + 0.6),
        new THREE.MeshStandardMaterial({ color: '#00843d', roughness: 0.5 })
      );
      roof.position.y = b.h + 0.15;
      roof.castShadow = true;
      g.add(roof);
      const signC = document.createElement('canvas');
      signC.width = 512;
      signC.height = 96;
      const sctx = signC.getContext('2d')!;
      sctx.fillStyle = '#00843d';
      sctx.fillRect(0, 0, 512, 96);
      sctx.fillStyle = '#ffffff';
      sctx.font = 'bold 56px sans-serif';
      sctx.textAlign = 'center';
      sctx.textBaseline = 'middle';
      sctx.fillText('ТАТНЕФТЬ', 256, 52);
      const signTex = new THREE.CanvasTexture(signC);
      signTex.colorSpace = THREE.SRGBColorSpace;
      const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTex, transparent: true }));
      sign.position.y = b.h + 1.1;
      sign.scale.set(7, 1.3, 1);
      g.add(sign);
    } else if (b.label === 'church') {
      // Купол и крестик сельской церкви.
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.7, 16, 12),
        new THREE.MeshStandardMaterial({ color: '#d4af37', roughness: 0.3, metalness: 0.6 })
      );
      dome.position.y = b.h + 0.5;
      dome.castShadow = true;
      g.add(dome);
      const cross = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.7, 0.08),
        new THREE.MeshStandardMaterial({ color: '#d4af37', metalness: 0.7, roughness: 0.3 })
      );
      cross.position.y = b.h + 1.3;
      g.add(cross);
    } else if (b.label === 'pipe') {
      // Труба ТАНЕКО с полосами.
      for (let i = 1; i <= 4; i++) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(1.32, 0.06, 8, 24),
          new THREE.MeshStandardMaterial({ color: '#c2410c', roughness: 0.7 })
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = (b.h / 5) * i;
        g.add(ring);
      }
    } else {
      // Плоская крыша с парапетом у обычных домов.
      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(b.w + 0.2, 0.18, b.d + 0.2),
        new THREE.MeshStandardMaterial({ color: '#4b5563', roughness: 0.9 })
      );
      roof.position.y = b.h + 0.09;
      roof.castShadow = true;
      g.add(roof);
    }

    cityGroup.add(g);
  };
  CITY_BUILDINGS.forEach(makeBuilding);

  // Деревья (крона + ствол), тоже отбрасывают тени.
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5d4037', roughness: 0.9 });
  const crownMat = new THREE.MeshStandardMaterial({ color: '#2d6a2e', roughness: 0.9 });
  for (const [tx, tz, ts] of CITY_TREES) {
    const tree = new THREE.Group();
    tree.position.set(tx, 0, tz);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.08 * ts, 0.11 * ts, 0.9 * ts, 8), trunkMat);
    trunk.position.y = 0.45 * ts;
    trunk.castShadow = true;
    tree.add(trunk);
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.7 * ts, 1.8 * ts, 10), crownMat);
    crown.position.y = 1.6 * ts;
    crown.castShadow = true;
    tree.add(crown);
    cityGroup.add(tree);
  }
  scene.add(cityGroup);

  // Разметка сторон света.
  const compassGroup = new THREE.Group();
  const dirs: Array<[string, THREE.Vector3, number]> = [
    ['С', new THREE.Vector3(0, 0, -1), 0],
    ['В', new THREE.Vector3(1, 0, 0), Math.PI / 2],
    ['Ю', new THREE.Vector3(0, 0, 1), Math.PI],
    ['З', new THREE.Vector3(-1, 0, 0), -Math.PI / 2],
  ];  const canvasTex = (text: string, color: string) => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = color;
    ctx.font = 'bold 96px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 64, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  for (const [label, dir, rotY] of dirs) {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: canvasTex(label, 'rgba(20,40,20,0.85)'),
        transparent: true,
      })
    );
    sprite.position.copy(dir.clone().multiplyScalar(GROUND_SIZE - 4));
    sprite.position.y = 0.6;
    sprite.scale.set(2.4, 2.4, 1);
    compassGroup.add(sprite);
    const tick = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.02, 1.2),
      new THREE.MeshBasicMaterial({ color: '#2f4a2a' })
    );
    tick.position.copy(dir.clone().multiplyScalar(GROUND_SIZE - 2.6));
    tick.rotation.y = rotY;
    compassGroup.add(tick);
  }
  scene.add(compassGroup);

  // --- Панели ---
  interface PanelRig {
    group: THREE.Group;
    plate: THREE.Mesh;
    normalHelper: THREE.ArrowHelper;
    label: string;
  }

  const makePanel = (x: number, label: string): PanelRig => {
    const group = new THREE.Group();
    group.position.set(x, 0, 0);

    // Опора.
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.13, 1.1, 12),
      new THREE.MeshStandardMaterial({ color: '#5b6770', roughness: 0.6, metalness: 0.4 })
    );
    post.position.y = 0.55;
    post.castShadow = true;
    group.add(post);

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.18, 1.1),
      new THREE.MeshStandardMaterial({ color: '#3d454d', roughness: 0.7 })
    );
    base.position.y = 0.09;
    base.castShadow = true;
    group.add(base);

    // Поворотная рама: rotation.x управляет высотным мотором,
    // group.rotation.y - азимутальным.
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.08, 1.8),
      new THREE.MeshStandardMaterial({ color: '#12233f', roughness: 0.35, metalness: 0.35 })
    );
    plate.position.y = 1.35;
    plate.castShadow = true;
    group.add(plate);

    // Ячейки на лицевой стороне.
    const cellsMat = new THREE.MeshStandardMaterial({
      color: '#1d4ed8',
      emissive: '#0b1e45',
      emissiveIntensity: 0.35,
      roughness: 0.2,
      metalness: 0.5,
    });
    const cellGeo = new THREE.BoxGeometry(0.36, 0.02, 0.5);
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        const cell = new THREE.Mesh(cellGeo, cellsMat);
        cell.position.set(-1.1 + i * 0.44, 1.41, -0.55 + j * 0.55);
        plate.add(cell);
        cell.position.sub(plate.position);
      }
    }

    // Стрелка нормали (визуализация направления панели).
    const normalHelper = new THREE.ArrowHelper(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 0),
      1.6,
      '#fbbf24',
      0.35,
      0.2
    );
    normalHelper.position.y = 1.45;
    plate.add(normalHelper);
    normalHelper.position.sub(plate.position);

    scene.add(group);
    return { group, plate, normalHelper, label };
  };

  const fixedRig = makePanel(-5, 'fixed');
  const trackerRig = makePanel(5, 'tracker');

  // --- Аккумуляторы (накопители энергии) у основания каждой панели ---
  interface BatteryRig {
    fill: THREE.Mesh;
    light: THREE.PointLight;
    fillMat: THREE.MeshStandardMaterial;
  }
  const makeBattery = (x: number, z: number, tint: number): BatteryRig => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.7, 0.55),
      new THREE.MeshStandardMaterial({ color: '#1c222b', roughness: 0.55, metalness: 0.3 })
    );
    body.position.y = 0.35;
    body.castShadow = true;
    g.add(body);
    // Окно индикатора заряда (светящийся столбик).
    const fillMat = new THREE.MeshStandardMaterial({
      color: tint,
      emissive: tint,
      emissiveIntensity: 0.6,
      roughness: 0.3,
    });
    const fill = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.5, 0.08), fillMat);
    fill.position.set(0.3, 0.35, 0.285);
    g.add(fill);
    const light = new THREE.PointLight(tint, 0.6, 3);
    light.position.set(0.3, 0.5, 0.6);
    g.add(light);
    scene.add(g);
    return { fill, light, fillMat };
  };
  const fixedBattery = makeBattery(-5, 1.3, 0xf59e0b);
  const trackerBattery = makeBattery(5, 1.3, 0x22c55e);

  // --- Манипулятор трекера (два мотора + Arduino) ---
  // Азимутальный мотор (вращение вокруг Y) на опоре.
  const azMotor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.22, 16),
    new THREE.MeshStandardMaterial({ color: '#1f2937', roughness: 0.4, metalness: 0.6 })
  );
  azMotor.position.y = 1.15;
  trackerRig.group.add(azMotor);

  // Высотный мотор (вращение вокруг X) на раме панели.
  const altMotor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, 0.3, 12),
    new THREE.MeshStandardMaterial({ color: '#374151', roughness: 0.4, metalness: 0.6 })
  );
  altMotor.rotation.z = Math.PI / 2;
  altMotor.position.set(1.35, 1.35, 0);
  trackerRig.group.add(altMotor);

  // Плата Arduino на основании трекера.
  const board = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.05, 0.4),
    new THREE.MeshStandardMaterial({ color: '#0f766e', roughness: 0.5 })
  );
  board.position.set(0.9, 0.21, 0.6);
  trackerRig.group.add(board);
  const chip = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.04, 0.18),
    new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.3 })
  );
  chip.position.set(0, 0.045, 0);
  board.add(chip);
  for (const sx of [-1, 1]) {
    const pins = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.06, 0.06),
      new THREE.MeshStandardMaterial({ color: '#111827' })
    );
    pins.position.set(0, 0.04, sx * 0.14);
    board.add(pins);
  }
  // LDR-датчики (4 фоторезистора) на маленькой крестовине перед панелью.
  const ldrCross = new THREE.Group();
  ldrCross.position.set(1.3, 1.5, 0);
  trackerRig.group.add(ldrCross);
  const ldrGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.12, 8);
  const ldrMat = new THREE.MeshStandardMaterial({ color: '#e5e7eb', roughness: 0.3 });
  for (const [dx, dz] of [[0.08, 0], [-0.08, 0], [0, 0.08], [0, -0.08]] as const) {
    const ldr = new THREE.Mesh(ldrGeo, ldrMat);
    ldr.position.set(dx, 0, dz);
    ldrCross.add(ldr);
  }

  // --- Солнце ---
  const sunMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.6, 24, 24),
    new THREE.MeshBasicMaterial({ color: '#fbbf24' })
  );
  scene.add(sunMesh);
  const sunGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: (() => {
        const c = document.createElement('canvas');
        c.width = c.height = 128;
        const ctx = c.getContext('2d')!;
        const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
        g.addColorStop(0, 'rgba(251,191,36,0.9)');
        g.addColorStop(1, 'rgba(251,191,36,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 128, 128);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
      })(),
      transparent: true,
      depthWrite: false,
    })
  );
  sunGlow.scale.set(9, 9, 1);
  scene.add(sunGlow);

  // --- Погода: облака и дождь ---
  const weatherState = { clouds: 0, rain: 0 };

  const cloudGroup = new THREE.Group();
  const cloudMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.85,
    roughness: 1,
  });
  for (let i = 0; i < 14; i++) {
    const cloud = new THREE.Group();
    const puffs = 3 + Math.floor(Math.random() * 3);
    for (let j = 0; j < puffs; j++) {
      const puff = new THREE.Mesh(
        new THREE.SphereGeometry(1 + Math.random() * 1.6, 10, 10),
        cloudMat
      );
      puff.position.set(
        (Math.random() - 0.5) * 4,
        (Math.random() - 0.5) * 0.8,
        (Math.random() - 0.5) * 2.5
      );
      cloud.add(puff);
    }
    cloud.position.set(
      (Math.random() - 0.5) * 70,
      16 + Math.random() * 8,
      (Math.random() - 0.5) * 70
    );
    cloudGroup.add(cloud);
  }
  scene.add(cloudGroup);

  const rainGroup = new THREE.Group();
  const rainMat = new THREE.LineBasicMaterial({ color: '#7aa7c7', transparent: true, opacity: 0.5 });
  const rainGeo = new THREE.BufferGeometry();
  const RAIN_COUNT = 900;
  const rainPos = new Float32Array(RAIN_COUNT * 6);
  for (let i = 0; i < RAIN_COUNT; i++) {
    const x = (Math.random() - 0.5) * 44;
    const y = Math.random() * 22;
    const z = (Math.random() - 0.5) * 44;
    rainPos[i * 6] = x;
    rainPos[i * 6 + 1] = y;
    rainPos[i * 6 + 2] = z;
    rainPos[i * 6 + 3] = x + 0.05;
    rainPos[i * 6 + 4] = y - 0.7;
    rainPos[i * 6 + 5] = z + 0.05;
  }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainGroup.add(rainLines);
  scene.add(rainGroup);

  function animateRain() {
    if (disposed) return;
    const pos = rainGeo.attributes.position as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < RAIN_COUNT; i++) {
      const y0 = arr[i * 6 + 1];
      const y1 = arr[i * 6 + 4];
      if (y1 < 0) {
        arr[i * 6 + 1] = 22;
        arr[i * 6 + 4] = 21.3;
      } else {
        arr[i * 6 + 1] = y0 - 0.55;
        arr[i * 6 + 4] = y1 - 0.55;
      }
    }
    pos.needsUpdate = true;
    rainMat.opacity = 0.15 + 0.4 * weatherState.rain;
  }

  // Лучи к панелям (видимая связь солнце -> панель).
  const rayFixedGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(),
  ]);
  const rayFixed = new THREE.Line(
    rayFixedGeo,
    new THREE.LineDashedMaterial({ color: '#f59e0b', dashSize: 0.4, gapSize: 0.25, transparent: true, opacity: 0.7 })
  );
  scene.add(rayFixed);

  const rayTrackerGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(),
  ]);
  const rayTracker = new THREE.Line(
    rayTrackerGeo,
    new THREE.LineDashedMaterial({ color: '#22c55e', dashSize: 0.4, gapSize: 0.25, transparent: true, opacity: 0.7 })
  );
  scene.add(rayTracker);

  // --- Небо меняется со временем суток ---
  const dayTop = new THREE.Color('#c8e0f4');
  const dayBottom = new THREE.Color('#eaf4fd');
  const nightTop = new THREE.Color('#0b1026');
  const nightBottom = new THREE.Color('#1c2b4a');

  function applySky(sunAlt: number, clouds: number, rain: number) {
    const t = THREE.MathUtils.smoothstep(sunAlt, -0.15, 0.12);
    const overcast = new THREE.Color('#6b7684');
    const rainGray = new THREE.Color('#4b5563');
    const top = nightTop.clone().lerp(dayTop, t).lerp(overcast, clouds * 0.8).lerp(rainGray, rain * 0.8);
    const bottom = nightBottom.clone().lerp(dayBottom, t).lerp(new THREE.Color('#8f98a3'), clouds * 0.8).lerp(new THREE.Color('#6b7280'), rain * 0.7);
    scene.background = top;
    fog.color = bottom;
    fog.near = 45 - rain * 25;
    fog.far = 160 - rain * 80;
    ambient.intensity = (0.25 + 0.5 * t) * (1 - 0.4 * clouds - 0.25 * rain);
    sunLight.intensity = 2.4 * clampPower(Math.sin(Math.max(0, sunAlt))) * Math.pow(1 - clouds, 2.2) * (1 - rain * 0.85);
    sunLight.visible = sunAlt > -0.05;
    sunMesh.visible = sunAlt > -0.05;
    sunGlow.visible = sunAlt > -0.05;
    sunMesh.material.opacity = Math.max(0.1, 1 - clouds * 0.8 - rain * 0.9);
    (sunMesh.material as THREE.MeshBasicMaterial).transparent = true;
    sunGlow.material.opacity = Math.max(0, Math.pow(1 - clouds, 2) - rain);
    cloudGroup.visible = clouds > 0.2 || rain > 0.05;
    cloudMat.opacity = 0.75 + 0.2 * clouds;
    cloudGroup.children.forEach((c, i) => {
      c.position.x += 0.004 + (i % 3) * 0.002;
      if (c.position.x > 38) c.position.x = -38;
    });
    rainGroup.visible = rain > 0.05;
  }

  // --- Обновление кадра ---
  const tmpA = new THREE.Vector3();

  function orientPlate(rig: PanelRig, panel: PanelState) {
    // Панель лежит в плоскости XZ (нормаль +Y). Наклон вокруг мировой оси
    // восток-запад задаёт высоту нормали; поворот группы вокруг Y - азимут.
    // group.rotation.y = a поворачивает локальную ось Z к направлению a.
    // Наклоняем вокруг локальной X так, чтобы нормаль поднялась на altitude
    // и смотрела в направлении azimuth.
    rig.group.rotation.y = Math.PI - panel.azimuth;
    rig.plate.rotation.x = Math.PI / 2 - panel.altitude;
  }

  const fixedPanel = fixedPanelAt(opts.site);
  orientPlate(fixedRig, fixedPanel);

  const fixedCellsMat = (fixedRig.plate.children[0] as THREE.Mesh)
    .material as THREE.MeshStandardMaterial;
  const trackerCellsMat = (trackerRig.plate.children[0] as THREE.Mesh)
    .material as THREE.MeshStandardMaterial;

  let disposed = false;
  let prevTrackerState: PanelState | null = null;
  const hourRef = { hour: 9 };
  const BATTERY_CAPACITY_WH = 500; // условная ёмкость накопителя, Вт·ч
  const BATT_EFF = 0.96; // КПД заряд-разряда аккумулятора
  const charge = { fixed: 0.35, tracker: 0.35 }; // 0..1

  function update(sun: SunPosition) {
    const clouds = Math.max(weatherState.clouds, cloudinessAt(hourRef.hour, opts.site));
    const rain = weatherState.rain;
    applySky(sun.altitude, clouds, rain);
    animateRain();

    const sv = sunVector(sun, 90);
    sunMesh.position.copy(sv);
    sunGlow.position.copy(sv);

    // Ориентация трекера.
    const trackerState = trackerPanel(sun);
    orientPlate(trackerRig, trackerState);

    // Скорость слежения (рад/с) для расчёта расхода моторов.
    let consW = trackerConsumptionW(0, 0, sun.altitude <= 0);
    if (prevTrackerState) {
      let dAz = trackerState.azimuth - prevTrackerState.azimuth;
      if (dAz > Math.PI) dAz -= 2 * Math.PI;
      if (dAz < -Math.PI) dAz += 2 * Math.PI;
      // Условный шаг времени между вызовами update - 10 с симуляционного времени.
      const STEP_S = 10;
      consW = trackerConsumptionW(
        Math.abs(dAz) / STEP_S,
        Math.abs(trackerState.altitude - prevTrackerState.altitude) / STEP_S,
        sun.altitude <= 0
      );
    }
    prevTrackerState = trackerState;

    // Свет и лучи.
    sunLight.position.copy(sv);
    sunLight.target.position.set(0, 0, 0);

    const panelCenter = (x: number) => tmpA.set(x, 1.4, 0);
    const tC = cellTemperatureC(sun, opts.site, hourRef.hour);
    const fFixed = clampPower(panelPowerIrradiance(fixedPanel, sun, opts.site, hourRef.hour, tC));
    const fTracker = clampPower(panelPowerIrradiance(trackerState, sun, opts.site, hourRef.hour, tC));

    function setRay(line: THREE.Line, x: number, f: number, colorHex: string) {
      const pos = line.geometry.attributes.position as THREE.BufferAttribute;
      const from = panelCenter(x);
      const to = sv.clone();
      pos.setXYZ(0, from.x, from.y, from.z);
      pos.setXYZ(1, to.x, to.y, to.z);
      pos.needsUpdate = true;
      line.geometry.computeBoundingSphere();
      const mat = line.material as THREE.LineDashedMaterial;
      mat.opacity = 0.15 + 0.55 * f;
      mat.color.set(f > 0.02 ? colorHex : '#6b7280');
    }
    setRay(rayFixed, -5, fFixed, '#f59e0b');
    setRay(rayTracker, 5, fTracker, '#22c55e');

    // Свечение ячеек по выработке.
    fixedCellsMat.emissiveIntensity = 0.1 + 1.2 * fFixed;
    trackerCellsMat.emissiveIntensity = 0.1 + 1.2 * fTracker;

    // Заряд накопителей (условный шаг 10 с симуляции, КПД батареи 96%).
    const STEP_H = (10 / 3600) * BATT_EFF;
    const fixedNet = fFixed * MAX_PANEL_W_SIM - 0; // статичная панель ничего не тратит
    const trackerNet = fTracker * MAX_PANEL_W_SIM - consW;
    charge.fixed = Math.min(1, Math.max(0, charge.fixed + (fixedNet / BATTERY_CAPACITY_WH) * STEP_H));
    charge.tracker = Math.min(1, Math.max(0, charge.tracker + (trackerNet / BATTERY_CAPACITY_WH) * STEP_H));

    fixedBattery.fill.scale.y = Math.max(0.02, charge.fixed);
    fixedBattery.fill.position.y = 0.1 + 0.25 * charge.fixed;
    fixedBattery.fillMat.emissiveIntensity = 0.3 + 1.2 * charge.fixed;
    fixedBattery.light.intensity = 0.2 + 1.4 * charge.fixed;
    trackerBattery.fill.scale.y = Math.max(0.02, charge.tracker);
    trackerBattery.fill.position.y = 0.1 + 0.25 * charge.tracker;
    trackerBattery.fillMat.emissiveIntensity = 0.3 + 1.2 * charge.tracker;
    trackerBattery.light.intensity = 0.2 + 1.4 * charge.tracker;

    opts.onFrame?.({
      fixedPowerFrac: fFixed,
      trackerPowerFrac: fTracker,
      trackerConsumptionW: consW,
      trackerAzimuth: trackerState.azimuth,
      trackerAltitude: trackerState.altitude,
    });
  }

  function animate() {
    if (disposed) return;
    requestAnimationFrame(animate);
    renderer.render(scene, camera);
  }
  animate();

  function onResize() {
    const w = container.clientWidth;
    const h = Math.max(1, container.clientHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  window.addEventListener('resize', onResize);

  return {
    update,
    setHour(h: number) {
      hourRef.hour = h;
    },
    setWeather(weather: { clouds: number; rain: number }) {
      weatherState.clouds = weather.clouds;
      weatherState.rain = weather.rain;
      rainGroup.visible = weather.rain > 0.05;
    },
    dispose() {
      disposed = true;
      window.removeEventListener('resize', onResize);
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('touchmove', onTouchMove);
      dom.removeEventListener('touchend', onTouchEnd);
      renderer.dispose();
      container.removeChild(renderer.domElement);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Sprite) {
          obj.geometry?.dispose?.();
          const m = obj.material as THREE.Material | THREE.Material[];
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else m?.dispose?.();
        }
      });
    },
  };
}
