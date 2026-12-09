// 3D views of the experiments (three.js). Every number still comes from physics.js;
// this file only decides how the numbers look. Drag to orbit; the 2D diagram stays as a fallback.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Color, HemisphereLight, DirectionalLight, PointLight,
  Group, Mesh, MeshStandardMaterial, SphereGeometry, CylinderGeometry, BoxGeometry, PlaneGeometry,
  TubeGeometry, CatmullRomCurve3, LineCurve3, Vector3, TorusGeometry, RingGeometry, CanvasTexture,
  SpriteMaterial, Sprite, BufferGeometry, Line, LineBasicMaterial, LineDashedMaterial, InstancedMesh,
  Object3D, SRGBColorSpace, DoubleSide, PCFShadowMap, GridHelper, Shape, ShapeGeometry, Fog, OrbitControls,
} from './vendor/three.js';
import { GRAVITY, formatNumber, pendulumSwing } from './physics.js';

const INK = '#1b2e55';
const INK2 = '#3b5578';
const GRAPHITE = '#575b63';
const RED = '#b0302b';
const MARKER = '#f2d65a';
const PAGE = '#fbfcf7';
const PLANETS = {
  earth: { ground: '#a7cf98', sky: '#e7f0f4' },
  moon: { ground: '#cfd1cb', sky: '#e8e9eb' },
  mars: { ground: '#dd9166', sky: '#f6e7dc' },
  jupiter: { ground: '#e0c49b', sky: '#f5ede0' },
};
const RAD = Math.PI / 180;

// ---------- small helpers ----------

const mat = (color, extra = {}) => new MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...extra });
const niceStep = (x) => { const p = 10 ** Math.floor(Math.log10(x)); return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= x); };
const tick = (v) => String(Number(v.toPrecision(6)));

/** A text label that always faces the camera and is never hidden behind objects. */
function label(text, { color = INK, size = 0.34, hand = false, weight = 600, bg = 'rgba(251,252,247,0.88)' } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const px = 56;
  const font = hand ? `400 ${px}px Kalam, cursive` : `${weight} ${px}px Lexend, system-ui, sans-serif`;
  ctx.font = font;
  c.width = Math.ceil(ctx.measureText(text).width) + 36;
  c.height = px + 30;
  ctx.font = font;
  if (bg) { ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(0, 0, c.width, c.height, 18); ctx.fill(); }
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 18, c.height / 2 + 2);
  const map = new CanvasTexture(c);
  map.colorSpace = SRGBColorSpace;
  const s = new Sprite(new SpriteMaterial({ map, depthTest: false, transparent: true }));
  const sz = size * 1.35; // labels read at demo distance on a projector
  s.scale.set((sz * c.width) / c.height, sz, 1);
  s.renderOrder = 10;
  return s;
}

function dashed(points, color = INK2, dash = 0.12) {
  const l = new Line(new BufferGeometry().setFromPoints(points), new LineDashedMaterial({ color, dashSize: dash, gapSize: dash * 0.8 }));
  l.computeLineDistances();
  return l;
}

function disposeTree(obj) {
  obj.traverse((o) => {
    o.geometry?.dispose();
    const m = o.material;
    for (const mm of Array.isArray(m) ? m : m ? [m] : []) { mm.map?.dispose(); mm.dispose(); }
  });
}

/** Animation length of a projectile flight, shared with the app's animation clock. */
export const flightSeconds = (run) => Math.min(3, Math.max(1.2, run.outputs.flightTime));
export const BOUNCE_SECONDS = 0.9;

// ---------- projectile ----------

const projectile = {
  camera: { pos: [4.4, 3.3, 10.6], target: [5, 1.7, 0] },
  key: (f) => JSON.stringify([f.current ? f.current.inputs : f.inputs, f.runs.length, Boolean(f.current), f.prediction]),
  build({ inputs, runs, current, prediction }) {
    const setup = current ? current.inputs : inputs;
    const g = GRAVITY[setup.gravity];
    const look = PLANETS[setup.gravity];
    const shown = runs.slice(-4).filter((r) => r !== current);
    const all = current ? [...shown, current] : shown;
    const maxX = Math.max(10, setup.speed ** 2 / g, prediction ?? 0, ...all.map((r) => r.outputs.range));
    const k = 10 / (maxX * 1.05); // world units per metre
    const group = new Group();

    const ground = new Mesh(new PlaneGeometry(60, 30), mat(look.ground, { roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(5, 0, 0);
    ground.receiveShadow = true;
    group.add(ground);

    const major = niceStep(maxX / 6);
    for (let x = 0; x * k <= 11; x += major) {
      group.add(new Line(new BufferGeometry().setFromPoints([new Vector3(x * k, 0.01, -1.4), new Vector3(x * k, 0.01, 1.4)]),
        new LineBasicMaterial({ color: INK, transparent: true, opacity: 0.35 })));
      const t = label(x === 0 ? '0' : `${tick(x)} m`, { size: 0.3, weight: 500, color: GRAPHITE, bg: null });
      t.position.set(x * k, 0.05, 1.9);
      group.add(t);
    }
    group.add(dashed([new Vector3(-0.5, 0.01, 0), new Vector3(11.5, 0.01, 0)], INK, 0.2));

    // launch tower and cannon
    const h = setup.height * k;
    if (h > 0.01) {
      const tower = new Mesh(new BoxGeometry(0.55, h, 0.55), mat(INK2));
      tower.position.set(0, h / 2, 0);
      tower.castShadow = true;
      group.add(tower);
    }
    const cannon = new Group();
    cannon.position.set(0, h, 0);
    const base = new Mesh(new SphereGeometry(0.28, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat(INK));
    const barrel = new Mesh(new CylinderGeometry(0.11, 0.14, 0.95, 20), mat(INK, { metalness: 0.4, roughness: 0.35 }));
    barrel.position.y = 0.475;
    const aim = new Group();
    aim.rotation.z = setup.angle * RAD - Math.PI / 2;
    aim.add(barrel);
    cannon.add(base, aim);
    cannon.traverse((o) => { o.castShadow = true; });
    group.add(cannon);
    const angleTag = label(`${setup.angle}°, ${setup.speed} m/s`, { hand: true, size: 0.38, color: INK2, bg: null });
    angleTag.position.set(1.3, h + 1.2, 0);
    group.add(angleTag);

    // earlier runs, faded
    for (const r of shown) {
      const tube = new Mesh(new TubeGeometry(curveOf(r, k), 100, 0.035, 6), mat(INK, { transparent: true, opacity: 0.25 }));
      group.add(tube);
    }

    // your prediction: a pencil flag
    if (prediction != null) {
      const x = prediction * k;
      const pole = new Mesh(new CylinderGeometry(0.025, 0.025, 1.1, 8), mat(GRAPHITE));
      pole.position.set(x, 0.55, 0);
      const shape = new Shape();
      shape.moveTo(0, 0); shape.lineTo(0.5, -0.15); shape.lineTo(0, -0.3);
      const flag = new Mesh(new ShapeGeometry(shape), mat(MARKER, { side: DoubleSide }));
      flag.position.set(x, 1.1, 0);
      const tag = label(`your guess ${formatNumber(prediction)} m`, { hand: true, size: 0.4, color: GRAPHITE });
      tag.position.set(x, 1.45, 0);
      group.add(pole, flag, tag);
    }

    let update = () => {};
    if (current) {
      const curve = curveOf(current, k);
      const trailGeo = new TubeGeometry(curve, 120, 0.055, 8);
      group.add(new Mesh(trailGeo, mat(INK)));
      const ball = new Mesh(new SphereGeometry(0.2, 32, 16), mat(RED, { roughness: 0.35 }));
      ball.castShadow = true;
      group.add(ball);

      const { range, maxHeight, flightTime } = current.outputs;
      const vx = current.inputs.speed * Math.cos(current.inputs.angle * RAD);
      const vy = current.inputs.speed * Math.sin(current.inputs.angle * RAD);
      const apexX = vy > 0 ? vx * (vy / g) : 0;
      const after = new Group();
      const ring = new Mesh(new RingGeometry(0.26, 0.36, 40), mat(INK));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(range * k, 0.02, 0);
      const landed = label(`landed ${formatNumber(range)} m`, { size: 0.4 });
      landed.position.set(range * k, 0.1, 1.0);
      const peak = label(`peak ${formatNumber(maxHeight)} m`, { size: 0.36 });
      peak.position.set(apexX * k, maxHeight * k + 0.45, 0);
      after.add(ring, landed, peak, dashed([new Vector3(apexX * k, maxHeight * k, 0), new Vector3(apexX * k, 0, 0)]));
      group.add(after);

      const dur = flightSeconds(current);
      const hop = Math.min(0.7, 0.2 + maxHeight * k * 0.2);
      const hops = [{ d: 0.5, h: hop, dx: 0.5 }, { d: 0.3, h: hop * 0.3, dx: 0.22 }];
      update = ({ t }) => {
        const frac = t === Infinity ? 1 : Math.min(1, t / dur);
        trailGeo.setDrawRange(0, Math.ceil(frac * 120) * 8 * 6);
        after.visible = frac >= 1;
        if (frac < 1) {
          const tau = frac * flightTime;
          ball.position.set(vx * tau * k, (current.inputs.height + vy * tau - 0.5 * g * tau * tau) * k + 0.2, 0);
          return;
        }
        // a couple of small bounces after landing (for show; the distance is the first landing)
        let bt = t === Infinity ? Infinity : t - dur;
        let x = range * k;
        for (const b of hops) {
          if (bt < b.d) {
            const p = bt / b.d;
            ball.position.set(x + b.dx * p, 0.2 + 4 * b.h * p * (1 - p), 0);
            return;
          }
          bt -= b.d;
          x += b.dx;
        }
        ball.position.set(x, 0.2, 0);
      };
    }
    return { group, update, sky: look.sky };
  },
};

function curveOf(run, k) {
  const { angle, speed, height, gravity } = run.inputs;
  const g = GRAVITY[gravity];
  const vx = speed * Math.cos(angle * RAD);
  const vy = speed * Math.sin(angle * RAD);
  const T = run.outputs.flightTime;
  const pts = Array.from({ length: 61 }, (_, i) => {
    const t = (T * i) / 60;
    return new Vector3(vx * t * k, Math.max(0, height + vy * t - 0.5 * g * t * t) * k + 0.05, 0);
  });
  return new CatmullRomCurve3(pts);
}

// ---------- pendulum ----------

const swings = new WeakMap();
function swingOf(run) {
  let s = swings.get(run);
  if (!s) {
    const span = 2.2 * run.outputs.period;
    s = { span, dt: span / 2400, pts: pendulumSwing(run.inputs, span, span / 2400) };
    swings.set(run, s);
  }
  return s;
}

const pendulum = {
  camera: { pos: [2.0, 3.4, 10.6], target: [1.7, 2.9, 0] },
  key: (f) => JSON.stringify([f.current ? f.current.inputs : f.inputs, Boolean(f.current), f.prediction, f.runs.length]),
  build({ inputs, current, prediction }) {
    const setup = current ? current.inputs : inputs;
    const S = 1.55;
    const pivotY = 5.7;
    const group = new Group();

    const floor = new Mesh(new PlaneGeometry(60, 30), mat('#e6ebdf', { roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    group.add(floor);
    const base = new Mesh(new BoxGeometry(2.8, 0.18, 1.4), mat(INK2));
    base.position.set(-0.6, 0.09, 0);
    const pole = new Mesh(new CylinderGeometry(0.07, 0.07, pivotY), mat(INK, { metalness: 0.4 }));
    pole.position.set(-1.7, pivotY / 2 + 0.09, 0);
    const arm = new Mesh(new BoxGeometry(1.85, 0.12, 0.12), mat(INK, { metalness: 0.4 }));
    arm.position.set(-0.8, pivotY, 0);
    const knob = new Mesh(new SphereGeometry(0.09, 16, 12), mat(INK));
    knob.position.set(0, pivotY, 0);
    for (const m of [base, pole, arm]) m.castShadow = true;
    group.add(base, pole, arm, knob);

    const L = setup.length * S;
    const A = setup.amplitude * RAD;
    const arc = Array.from({ length: 41 }, (_, i) => {
      const p = -A + (2 * A * i) / 40;
      return new Vector3(L * Math.sin(p), pivotY - L * Math.cos(p), 0);
    });
    group.add(dashed(arc), dashed([new Vector3(0, pivotY, 0), new Vector3(0, pivotY - L - 0.35, 0)]));
    const ang = label(`${setup.amplitude}°`, { hand: true, size: 0.4, color: INK2, bg: null });
    ang.position.set(0.45, pivotY - 0.75, 0);
    const len = label(`${setup.length.toFixed(1)} m`, { hand: true, size: 0.36, color: INK2, bg: null });
    len.position.set(-0.55, pivotY - L / 2, 0);
    group.add(ang, len);

    const swing = new Group();
    swing.position.set(0, pivotY, 0);
    const string = new Mesh(new CylinderGeometry(0.014, 0.014, L, 6), mat(GRAPHITE));
    string.position.y = -L / 2;
    const r = 0.16 + 0.24 * Math.cbrt(setup.mass / 5);
    const bob = new Mesh(new SphereGeometry(r, 32, 16), mat(RED, { metalness: 0.3, roughness: 0.3 }));
    bob.position.y = -L;
    bob.castShadow = true;
    const massTag = label(`${setup.mass.toFixed(1)} kg`, { hand: true, size: 0.34, color: INK2, bg: null });
    massTag.position.set(r + 0.5, -L, 0);
    swing.add(string, bob, massTag);
    group.add(swing);

    // a chart recorder on the wall behind: the swing angle traced over time
    const chart = document.createElement('canvas');
    chart.width = 1024;
    chart.height = 420;
    const tex = new CanvasTexture(chart);
    tex.colorSpace = SRGBColorSpace;
    const panel = new Mesh(new PlaneGeometry(6.2, 2.55), new MeshStandardMaterial({ map: tex, roughness: 0.9 }));
    panel.position.set(4.2, 2.1, -1.2);
    const frame = new Mesh(new BoxGeometry(6.4, 2.75, 0.08), mat(INK));
    frame.position.set(4.2, 2.1, -1.26);
    group.add(frame, panel);

    const run = current;
    const swingData = run ? swingOf(run) : null;
    const update = ({ t }) => {
      let theta = A;
      if (swingData && t !== Infinity) theta = swingData.pts[Math.min(swingData.pts.length - 1, Math.round(t / swingData.dt))].theta;
      swing.rotation.z = theta;
      drawTrace(chart.getContext('2d'), swingData, run, A, t, prediction);
      tex.needsUpdate = true;
    };
    return { group, update, sky: '#eef2e6' };
  },
};

function drawTrace(ctx, swing, run, A, t, prediction) {
  const W = 1024;
  const H = 420;
  ctx.fillStyle = PAGE;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(62,112,74,0.18)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= W; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  const x0 = 60;
  const x1 = W - 30;
  const top = 70;
  const bot = H - 80;
  const mid = (top + bot) / 2;
  ctx.strokeStyle = INK; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x0, mid); ctx.lineTo(x1, mid); ctx.moveTo(x0, top); ctx.lineTo(x0, bot); ctx.stroke();
  ctx.fillStyle = GRAPHITE;
  if (!swing) {
    ctx.font = '400 56px Kalam, cursive';
    ctx.fillText('Run it to trace the swing', x0 + 150, mid - 10);
    if (prediction != null) ctx.fillText(`your guess: ${formatNumber(prediction)} s per swing`, x0 + 110, mid + 70);
    return;
  }
  const T = run.outputs.period;
  const xs = (time) => x0 + (time / swing.span) * (x1 - x0);
  const ys = (th) => mid - (th / A) * ((bot - top) / 2) * 0.9;
  ctx.strokeStyle = INK; ctx.lineWidth = 7;
  ctx.beginPath();
  for (const p of swing.pts) {
    if (p.t > t) break;
    if (p.t === 0) ctx.moveTo(xs(0), ys(p.theta)); else ctx.lineTo(xs(p.t), ys(p.theta));
  }
  ctx.stroke();
  ctx.font = '700 42px Lexend, sans-serif';
  for (const n of [1, 2]) {
    if (n * T > Math.min(t, swing.span)) break;
    ctx.strokeStyle = RED; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(xs(n * T), top); ctx.lineTo(xs(n * T), bot); ctx.stroke();
    if (n === 1) { ctx.fillStyle = INK; ctx.fillText(`one swing = ${formatNumber(T)} s`, Math.min(xs(T) + 12, W - 470), top - 14); }
  }
  if (prediction != null) {
    const x = xs(Math.min(prediction, swing.span));
    ctx.setLineDash([12, 10]); ctx.strokeStyle = GRAPHITE; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bot); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = GRAPHITE; ctx.font = '400 50px Kalam, cursive';
    ctx.fillText(`your guess ${formatNumber(prediction)} s`, Math.min(Math.max(x - 170, 10), W - 420), bot + 52);
  }
}

// ---------- circuit ----------

const circuit = {
  camera: { pos: [0, 6.9, 7.3], target: [0, 0.3, 0.5] },
  key: (f) => JSON.stringify([f.current ? f.current.inputs : f.inputs, f.current ? f.current.outputs : null, f.prediction]),
  build({ inputs, current, prediction }) {
    const setup = current ? current.inputs : inputs;
    const out = current?.outputs;
    const group = new Group();
    const x0 = -3.6;
    const x1 = 3.6;
    const zT = -1.8;
    const zB = 1.8;
    const xa = 0;
    const y = 0.12;
    const P = (x, z) => new Vector3(x, y, z);

    const board = new Mesh(new BoxGeometry(9.6, 0.16, 5.6), mat('#f4f1e6', { roughness: 0.9 }));
    board.position.set(0, -0.08, 0.2);
    board.receiveShadow = true;
    const grid = new GridHelper(9.6, 24, '#b5c7a8', '#d5e0cc');
    grid.position.set(0, 0.005, 0.2);
    grid.scale.z = 5.6 / 9.6;
    group.add(board, grid);

    const series = setup.layout === 'series';
    const segs = series
      ? [[P(x0, -0.62), P(x0, zT)], [P(x0, zT), P(x1, zT)], [P(x1, zT), P(x1, zB)], [P(x1, zB), P(x0, zB)], [P(x0, zB), P(x0, 0.62)]].map((s) => [...s, out?.current])
      : [[P(x0, -0.62), P(x0, zT), out?.current], [P(x0, zT), P(xa, zT), out?.current], [P(xa, zT), P(x1, zT), out?.i2],
        [P(xa, zT), P(xa, zB), out?.i1], [P(x1, zT), P(x1, zB), out?.i2], [P(x1, zB), P(xa, zB), out?.i2],
        [P(xa, zB), P(x0, zB), out?.current], [P(x0, zB), P(x0, 0.62), out?.current]];
    const wire = mat(INK, { roughness: 0.4 });
    for (const [a, b] of segs) {
      const tube = new Mesh(new TubeGeometry(new LineCurve3(a, b), 1, 0.055, 10), wire);
      tube.castShadow = true;
      group.add(tube);
    }
    for (const c of series ? [P(x0, zT), P(x1, zT), P(x1, zB), P(x0, zB)] : [P(x0, zT), P(xa, zT), P(x1, zT), P(x1, zB), P(xa, zB), P(x0, zB)]) {
      const joint = new Mesh(new SphereGeometry(0.075, 12, 8), wire);
      joint.position.copy(c);
      group.add(joint);
    }

    // battery lying along the left wire, + end towards the back
    const battery = new Group();
    const body = new Mesh(new CylinderGeometry(0.42, 0.42, 1.25, 32), mat(INK, { metalness: 0.3 }));
    const band = new Mesh(new CylinderGeometry(0.43, 0.43, 0.3, 32), mat(MARKER));
    band.position.y = 0.45;
    const cap = new Mesh(new CylinderGeometry(0.15, 0.15, 0.14, 20), mat('#9aa3ad', { metalness: 0.7, roughness: 0.3 }));
    cap.position.y = 0.69;
    battery.add(body, band, cap);
    battery.rotation.x = -Math.PI / 2;
    battery.position.set(x0, 0.42, 0);
    battery.traverse((o) => { o.castShadow = true; });
    group.add(battery);
    const volts = label(`${setup.voltage} V`, { size: 0.46 });
    volts.position.set(x0 - 1.05, 0.6, 0);
    const plus = label('+', { size: 0.42, bg: null });
    plus.position.set(x0 + 0.55, 0.5, -0.75);
    group.add(volts, plus);

    // bulbs: brightness from power, on a log scale so dim and bright bulbs both read
    const bulbAt = series ? [P(xa, zT), P(x1, 0)] : [P(xa, 0), P(x1, 0)];
    [['A', setup.r1, out?.i1, out?.p1], ['B', setup.r2, out?.i2, out?.p2]].forEach(([name, ohms, amps, watts], i) => {
      const c = bulbAt[i];
      const glow = watts == null ? 0 : Math.min(1, Math.log10(1 + watts) / 2);
      const socket = new Mesh(new CylinderGeometry(0.3, 0.34, 0.42, 24), mat('#8f98a3', { metalness: 0.6, roughness: 0.35 }));
      socket.position.set(c.x, 0.25, c.z);
      const glass = new Mesh(new SphereGeometry(0.58, 32, 24), new MeshStandardMaterial({
        color: glow > 0.01 ? '#ffd94a' : '#dfe6ee', transparent: true, opacity: 0.55 + 0.35 * glow, roughness: 0.08,
        emissive: new Color('#ffd36b'), emissiveIntensity: glow * 2.2,
      }));
      glass.position.set(c.x, 0.98, c.z);
      const filament = new Mesh(new TorusGeometry(0.16, 0.03, 8, 24), new MeshStandardMaterial({
        color: glow > 0.01 ? MARKER : '#6b5a32', emissive: new Color(MARKER), emissiveIntensity: glow * 3,
      }));
      filament.position.set(c.x, 0.95, c.z);
      socket.castShadow = true;
      group.add(socket, glass, filament);
      // Always two lights (off = 0): a changing light count would recompile every shader.
      const light = new PointLight('#ffcf5a', glow > 0.01 ? 1 + glow * 7 : 0, 5, 1);
      light.position.set(c.x, 1.05, c.z);
      group.add(light);
      const name1 = label(`${name}: ${ohms} Ω`, { size: 0.36 });
      const side = c.x > 2 ? -1.35 : 1.35; // labels on whichever side has room
      name1.position.set(c.x + side, 1.35, c.z);
      group.add(name1);
      if (amps != null) {
        const reading = label(`${formatNumber(amps)} A, ${formatNumber(watts)} W`, { size: 0.32, weight: 500, color: INK2 });
        reading.position.set(c.x + side, 0.85, c.z);
        group.add(reading);
      }
    });

    if (out) {
      const total = label(`${formatNumber(out.current)} A from the battery`, { size: 0.36 });
      total.position.set(x0 + 2.1, 0.15, zB + 0.75);
      group.add(total);
    }
    if (prediction != null) {
      const guess = label(`your guess ${formatNumber(prediction)} A`, { hand: true, size: 0.42, color: GRAPHITE });
      guess.position.set(x0 + 2.1, 0.15, zB + (out ? 1.35 : 0.75));
      group.add(guess);
    }

    // moving charge (conventional current), speed on a log scale
    const dots = new InstancedMesh(new SphereGeometry(0.075, 10, 8), mat(RED, { emissive: new Color(RED), emissiveIntensity: 0.4 }), 320);
    dots.count = 0;
    group.add(dots);
    const dummy = new Object3D();
    const update = ({ t }) => {
      if (!out) { dots.count = 0; return; }
      const time = t === Infinity ? 5 : t;
      let n = 0;
      for (const [a, b, amps] of segs) {
        const len = a.distanceTo(b);
        const speed = 0.35 + 0.9 * Math.log10(1 + amps * 10);
        const gap = 0.42;
        for (let d = (time * speed) % gap; d < len && n < 320; d += gap) {
          dummy.position.lerpVectors(a, b, d / len);
          dummy.updateMatrix();
          dots.setMatrixAt(n++, dummy.matrix);
        }
      }
      dots.count = n;
      dots.instanceMatrix.needsUpdate = true;
    };
    return { group, update, sky: '#eef2e6' };
  },
};

const VIEWS = { projectile, pendulum, circuit };

// ---------- stage ----------

/** Throws if WebGL is unavailable; the caller then keeps the 2D diagram. */
export function createStage3D(canvas) {
  const renderer = new WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const scene = new Scene();
  const camera = new PerspectiveCamera(38, 16 / 9, 0.1, 200);
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = false; // keep the page scroll wheel for the page
  controls.enablePan = false;
  controls.minPolarAngle = 0.2;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.addEventListener('change', () => renderer.render(scene, camera));

  scene.add(new HemisphereLight('#ffffff', '#b9c4b0', 2.2));
  const sun = new DirectionalLight('#ffffff', 2.4);
  sun.position.set(6, 12, 8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -10, right: 14, top: 10, bottom: -8, near: 1, far: 40 });
  scene.add(sun);

  let shown = { id: null, key: null, group: null, update: null };

  function draw(id, frame) {
    const view = VIEWS[id];
    if (id !== shown.id) {
      camera.position.set(...view.camera.pos);
      controls.target.set(...view.camera.target);
      controls.update();
    }
    const key = view.key(frame);
    if (id !== shown.id || key !== shown.key) {
      if (shown.group) { scene.remove(shown.group); disposeTree(shown.group); }
      const built = view.build(frame);
      scene.add(built.group);
      scene.background = new Color(built.sky);
      scene.fog = new Fog(built.sky, 16, 42); // the ground fades into the sky instead of ending at an edge
      shown = { id, key, ...built };
    }
    shown.update(frame);
    renderer.render(scene, camera);
  }

  function resize(w, h) {
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  return { draw, resize };
}
