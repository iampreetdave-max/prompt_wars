// Physics engines and the concept library.
// Shared by the browser (simulation + UI), the server (input validation, data for
// the model) and the tests. Every number a student sees comes from this file,
// never from the language model.

export const GRAVITY = { earth: 9.81, moon: 1.62, mars: 3.71, jupiter: 24.79 };
const PLANETS = [
  { value: 'earth', label: 'Earth (9.81 m/s²)', icon: '/icons/earth.svg' },
  { value: 'moon', label: 'Moon (1.62 m/s²)', icon: '/icons/moon.svg' },
  { value: 'mars', label: 'Mars (3.71 m/s²)', icon: '/icons/mars.svg' },
  { value: 'jupiter', label: 'Jupiter (24.79 m/s²)', icon: '/icons/jupiter.svg' },
];
const RAD = Math.PI / 180;

// ---------- engines (pure functions, SI units) ----------

export function projectile({ angle, speed, height, gravity }) {
  const g = GRAVITY[gravity];
  const vx = speed * Math.cos(angle * RAD);
  const vy = speed * Math.sin(angle * RAD);
  const flightTime = (vy + Math.sqrt(vy * vy + 2 * g * height)) / g;
  return { range: vx * flightTime, maxHeight: height + (vy * vy) / (2 * g), flightTime };
}

/** Points along the flight path, for drawing. */
export function projectilePath(p, samples = 80) {
  const g = GRAVITY[p.gravity];
  const { flightTime } = projectile(p);
  const vx = p.speed * Math.cos(p.angle * RAD);
  const vy = p.speed * Math.sin(p.angle * RAD);
  return Array.from({ length: samples + 1 }, (_, i) => {
    const t = (flightTime * i) / samples;
    return { t, x: vx * t, y: Math.max(0, p.height + vy * t - 0.5 * g * t * t) };
  });
}

const agm = (a, b) => {
  for (let i = 0; i < 40 && Math.abs(a - b) > 1e-15; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)];
  return a;
};

export function pendulum({ length, mass, amplitude, gravity }) {
  const g = GRAVITY[gravity];
  const smallAnglePeriod = 2 * Math.PI * Math.sqrt(length / g);
  const drop = length * (1 - Math.cos(amplitude * RAD));
  return {
    // Exact period for any amplitude (arithmetic-geometric mean form).
    period: smallAnglePeriod / agm(1, Math.cos((amplitude * RAD) / 2)),
    maxSpeed: Math.sqrt(2 * g * drop),
    energy: mass * g * drop,
  };
}

/** Swing angle (radians) over time from a numerical (RK4) solution, for animation. */
export function pendulumSwing({ length, amplitude, gravity }, duration, dt = 1 / 240) {
  const k = GRAVITY[gravity] / length;
  const acc = (th) => -k * Math.sin(th);
  let th = amplitude * RAD;
  let w = 0;
  const out = [{ t: 0, theta: th }];
  for (let t = dt; t <= duration + 1e-9; t += dt) {
    const k1t = w, k1w = acc(th);
    const k2t = w + (dt / 2) * k1w, k2w = acc(th + (dt / 2) * k1t);
    const k3t = w + (dt / 2) * k2w, k3w = acc(th + (dt / 2) * k2t);
    const k4t = w + dt * k3w, k4w = acc(th + dt * k3t);
    th += (dt / 6) * (k1t + 2 * k2t + 2 * k3t + k4t);
    w += (dt / 6) * (k1w + 2 * k2w + 2 * k3w + k4w);
    out.push({ t, theta: th });
  }
  return out;
}

export function circuit({ voltage, r1, r2, layout }) {
  if (layout === 'series') {
    const current = voltage / (r1 + r2);
    return {
      totalResistance: r1 + r2, current, i1: current, i2: current,
      v1: current * r1, v2: current * r2, p1: current * current * r1, p2: current * current * r2,
    };
  }
  const i1 = voltage / r1;
  const i2 = voltage / r2;
  return {
    totalResistance: 1 / (1 / r1 + 1 / r2), current: i1 + i2, i1, i2,
    v1: voltage, v2: voltage, p1: voltage * i1, p2: voltage * i2,
  };
}

// ---------- concept library ----------

export const CONCEPTS = [
  {
    id: 'projectile',
    subject: 'Physics',
    topic: 'Motion',
    title: 'Projectile motion',
    difficulty: 'Beginner',
    summary: 'Launch a ball and find out what decides how far it flies.',
    assumptions: 'No air resistance. The ball lands on flat ground at height 0.',
    compute: projectile,
    params: [
      { key: 'angle', label: 'Launch angle', unit: '°', min: 5, max: 85, step: 1, value: 45, ui: 'protractor' },
      { key: 'speed', label: 'Launch speed', unit: 'm/s', min: 5, max: 40, step: 1, value: 20, ui: 'rocket' },
      { key: 'height', label: 'Launch height', unit: 'm', min: 0, max: 20, step: 1, value: 0 },
      { key: 'gravity', label: 'Planet', options: PLANETS, value: 'earth' },
    ],
    outputs: [
      { key: 'range', label: 'Distance travelled', unit: 'm' },
      { key: 'maxHeight', label: 'Highest point', unit: 'm' },
      { key: 'flightTime', label: 'Time in the air', unit: 's' },
    ],
    predict: { key: 'range', question: 'How far from the launcher will the ball land?', over: 'too far', under: 'short' },
    misconceptions: [
      { id: 'steeper_farther', text: 'A steeper launch always sends the ball farther.' },
      { id: 'heavier_farther', text: 'A heavier ball would fall faster or fly a different distance.' },
      { id: 'linked_motion', text: 'The sideways motion slows down or speeds up because of gravity.' },
      { id: 'always_45', text: '45° is always the best angle, even when launched from a height.' },
      { id: 'linear_speed', text: 'Doubling the launch speed doubles the distance.' },
    ],
    activity: {
      title: 'The best launch angle',
      goal: 'Find the launch angle that sends the ball farthest on flat ground.',
      steps: [
        { text: 'Start on Earth at 20 m/s from the ground, angled at 30°. Predict the distance, then run it.', set: { angle: 30, speed: 20, height: 0, gravity: 'earth' } },
        { text: 'Change only the angle, to 60°. Predict first. How does it compare with 30°?', set: { angle: 60 } },
        { text: 'Try 45°. Does it beat both 30° and 60°?', set: { angle: 45 } },
        { text: 'Raise the launcher to 15 m and compare 40° with 45°. Which wins now?', set: { height: 15, angle: 40 } },
      ],
      quiz: [
        {
          q: 'On flat ground, you launch at 30° and then at 60° with the same speed. What happens?',
          options: ['60° goes about twice as far', 'Both land at the same distance', '30° goes much farther', '60° goes farther because it stays up longer'],
          answer: 1,
          why: 'Angles that add up to 90° give the same distance on flat ground: 60° stays up longer but moves forward more slowly.',
        },
        {
          q: 'From a cliff, one ball is thrown sideways while an identical ball is dropped at the same moment. Which lands first?',
          options: ['The thrown ball', 'The dropped ball', 'Both land at the same time', 'It depends on how hard it is thrown'],
          answer: 2,
          why: 'Both start with no downward speed, and sideways motion does not change how fast gravity pulls them down.',
        },
        {
          q: 'Moon gravity is about one sixth of Earth’s. With the same launch from the ground, the ball travels about…',
          options: ['the same distance', '6 times farther', '2.4 times farther', '6 times shorter'],
          answer: 1,
          why: 'On flat ground the distance is proportional to 1 ÷ gravity, so one sixth of the gravity gives six times the distance.',
        },
      ],
    },
    hints: [
      'Look at the two runs side by side. Which input did you change, and what happened to the time in the air?',
      'Change only the angle and keep everything else the same. Watch both the time in the air and how fast the ball moves sideways.',
      'A steep launch stays up longer but moves sideways slowly; a flat launch moves fast but lands quickly. Distance is sideways speed × time in the air. Which angle balances the two?',
    ],
  },
  {
    id: 'pendulum',
    subject: 'Physics',
    topic: 'Motion',
    title: 'Simple pendulum',
    difficulty: 'Intermediate',
    summary: 'Change the string, the weight and the swing. Only some of them change the rhythm.',
    assumptions: 'Light, rigid string and no friction. The period shown is exact for any swing size.',
    compute: pendulum,
    params: [
      { key: 'length', label: 'String length', unit: 'm', min: 0.2, max: 3, step: 0.1, value: 1 },
      { key: 'mass', label: 'Bob mass', unit: 'kg', min: 0.1, max: 5, step: 0.1, value: 1 },
      { key: 'amplitude', label: 'Release angle', unit: '°', min: 5, max: 80, step: 1, value: 10, ui: 'protractor-down' },
      { key: 'gravity', label: 'Planet', options: PLANETS, value: 'earth' },
    ],
    outputs: [
      { key: 'period', label: 'Time for one full swing', unit: 's' },
      { key: 'maxSpeed', label: 'Top speed', unit: 'm/s' },
      { key: 'energy', label: 'Swing energy', unit: 'J' },
    ],
    predict: { key: 'period', question: 'How long will one full swing, there and back, take?', over: 'too slow', under: 'too fast' },
    misconceptions: [
      { id: 'mass_changes_period', text: 'A heavier bob swings faster or slower.' },
      { id: 'period_linear_length', text: 'Doubling the string length doubles the swing time.' },
      { id: 'amplitude_big_effect', text: 'A bigger swing takes much longer, in proportion to its size.' },
      { id: 'mass_no_effect_at_all', text: 'Mass has no effect on anything about the swing (it does change the energy).' },
    ],
    activity: {
      title: 'What sets the rhythm of a swing?',
      goal: 'Find out which inputs change how long one swing takes, and which do not.',
      steps: [
        { text: 'Start with a 1 m string, a 1 kg bob and a 10° release on Earth. Predict the swing time, then run it.', set: { length: 1, mass: 1, amplitude: 10, gravity: 'earth' } },
        { text: 'Make the bob 4 kg and change nothing else. Predict first.', set: { mass: 4 } },
        { text: 'Back to 1 kg. Shorten the string to 0.5 m, then try 2 m. How did the time change when the length went up 4 times?', set: { mass: 1, length: 0.5 } },
        { text: 'With a 1 m string, release from 50° instead of 10°. Is the swing much slower?', set: { length: 1, amplitude: 50 } },
      ],
      quiz: [
        {
          q: 'You double the mass of the bob. What happens to the time for one swing?',
          options: ['It doubles', 'It halves', 'It stays the same', 'It gets a little longer'],
          answer: 2,
          why: 'A heavier bob is harder to speed up, but gravity pulls on it equally harder, so mass cancels out.',
        },
        {
          q: 'To make one swing take twice as long, the string must be…',
          options: ['twice as long', 'half as long', '4 times as long', '1.4 times as long'],
          answer: 2,
          why: 'Swing time grows with the square root of the length, so doubling the time needs 4 times the length.',
        },
        {
          q: 'You release the bob from 60° instead of 10°. The swing time…',
          options: ['is about 6 times longer', 'is a little longer, about 7%', 'is exactly the same', 'is shorter'],
          answer: 1,
          why: 'For small swings the time barely depends on the release angle; large swings take only slightly longer.',
        },
      ],
    },
    hints: [
      'Compare two runs where only one input changed. Did the swing time move at all?',
      'Try changing the mass while keeping the length fixed, then do the opposite. Which one moves the swing time?',
      'Gravity pulls a heavier bob harder, but it is also harder to speed up, so those two effects cancel. Length is different: what happened to the time when the length went up 4 times?',
    ],
  },
  {
    id: 'circuit',
    subject: 'Physics',
    topic: 'Electricity',
    title: 'Current in a circuit',
    difficulty: 'Beginner',
    summary: 'Wire two bulbs in series or in parallel and follow the current.',
    assumptions: 'Ideal battery with no internal resistance. The bulbs act like fixed resistors.',
    compute: circuit,
    params: [
      { key: 'voltage', label: 'Battery voltage', unit: 'V', min: 1.5, max: 24, step: 0.5, value: 12 },
      { key: 'r1', label: 'Bulb A resistance', unit: 'Ω', min: 1, max: 100, step: 1, value: 10 },
      { key: 'r2', label: 'Bulb B resistance', unit: 'Ω', min: 1, max: 100, step: 1, value: 10 },
      { key: 'layout', label: 'Wiring', options: [{ value: 'series', label: 'Series (one path)', icon: '/icons/series.svg' }, { value: 'parallel', label: 'Parallel (two paths)', icon: '/icons/parallel.svg' }], value: 'series' },
    ],
    outputs: [
      { key: 'current', label: 'Current from the battery', unit: 'A' },
      { key: 'totalResistance', label: 'Total resistance', unit: 'Ω' },
      { key: 'i1', label: 'Current through bulb A', unit: 'A' },
      { key: 'i2', label: 'Current through bulb B', unit: 'A' },
      { key: 'p1', label: 'Bulb A power', unit: 'W' },
      { key: 'p2', label: 'Bulb B power', unit: 'W' },
    ],
    predict: { key: 'current', question: 'How much current will flow out of the battery?', over: 'too high', under: 'too low' },
    misconceptions: [
      { id: 'current_used_up', text: 'Current gets used up by the first bulb, so less reaches the second.' },
      { id: 'constant_current', text: 'A battery always pushes out the same current, whatever is connected.' },
      { id: 'parallel_adds_resistance', text: 'Adding a bulb in parallel increases the total resistance.' },
      { id: 'closer_bulb_brighter', text: 'The bulb closer to the battery is always brighter.' },
    ],
    activity: {
      title: 'Where does the current go?',
      goal: 'Compare how current flows through two bulbs in series and in parallel.',
      steps: [
        { text: 'Wire two 10 Ω bulbs in series to a 12 V battery. Predict the battery current, then run it.', set: { voltage: 12, r1: 10, r2: 10, layout: 'series' } },
        { text: 'Change bulb B to 30 Ω. Does the current through bulb A change?', set: { r2: 30 } },
        { text: 'Put bulb B back to 10 Ω and switch to parallel. Predict the battery current first.', set: { r2: 10, layout: 'parallel' } },
        { text: 'Still in parallel, change bulb B to 30 Ω. Which bulb is brighter now, and why?', set: { r2: 30 } },
      ],
      quiz: [
        {
          q: 'Two bulbs are in series. How does the current through the first bulb compare with the second?',
          options: ['More in the first, because it gets used up', 'The same in both', 'More in the second', 'It depends on which is closer to the battery'],
          answer: 1,
          why: 'In series there is only one path, so the same current flows everywhere. Energy is transferred to the bulbs; the current is not used up.',
        },
        {
          q: 'You add a second identical bulb in parallel with the first. The current from the battery…',
          options: ['halves', 'stays the same', 'doubles', 'drops to zero'],
          answer: 2,
          why: 'Each parallel branch gets the full battery voltage and draws its own current, so the battery supplies both.',
        },
        {
          q: 'The battery stays at 12 V and you double the total resistance. The current…',
          options: ['doubles', 'halves', 'stays the same', 'becomes 4 times bigger'],
          answer: 1,
          why: 'Current = voltage ÷ resistance, so twice the resistance means half the current.',
        },
      ],
    },
    hints: [
      'Look at the current through bulb A and bulb B in your last run. Are they the same or different?',
      'Keep the voltage fixed and change only the wiring between series and parallel. Watch the battery current.',
      'Current = voltage ÷ resistance. In series the resistances add up; in parallel each bulb gets the full voltage. Which wiring gives the battery an easier path?',
    ],
  },
];

export const conceptById = (id) => CONCEPTS.find((c) => c.id === id);

/** A control's value as the student sees it: "45°", "1.0 m", "Earth". Also used in prompts. */
export function formatParam(param, value) {
  if (param.options) return (param.options.find((o) => o.value === value)?.label ?? String(value)).split(' (')[0];
  const n = Number(value).toFixed(decimals(param.step));
  return param.unit === '°' ? `${n}°` : `${n} ${param.unit}`;
}

/**
 * How far a prediction was from the result, in words a student reads on the screen:
 * { diff, ratio, spotOn, text: '14.7 m short' or 'spot on', pct: '42%' }. Null without a prediction.
 */
export function predictionGap(concept, run) {
  if (run.prediction == null) return null;
  const actual = run.outputs[concept.predict.key];
  const diff = run.prediction - actual;
  const ratio = diff / actual;
  const unit = concept.outputs.find((o) => o.key === concept.predict.key).unit;
  const spotOn = Math.abs(ratio) <= 0.1;
  const words = diff > 0 ? concept.predict.over : concept.predict.under;
  return { diff, ratio, spotOn, text: spotOn ? 'spot on' : `${formatNumber(Math.abs(diff))} ${unit} ${words}`, pct: `${Math.round(Math.abs(ratio) * 100)}%` };
}

/** One number format for the screen and for the model, so both see the same figures. */
export function formatNumber(x) {
  const a = Math.abs(x);
  return x.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : 2);
}

// ---------- validation shared by browser and server ----------

const decimals = (step) => (String(step).split('.')[1] || '').length;

/** Snap a number onto the control's grid, or return null if it is not allowed. */
export function cleanValue(param, raw) {
  if (param.options) return param.options.some((o) => o.value === raw) ? raw : null;
  const v = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < param.min || v > param.max) return null;
  const snapped = param.min + Math.round((v - param.min) / param.step) * param.step;
  return Number(Math.min(param.max, snapped).toFixed(decimals(param.step)));
}

/** Validate a partial set of inputs ({key: value}). Returns null if any key or value is not allowed. */
export function cleanSet(concept, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const param = concept.params.find((p) => p.key === key);
    const v = param && cleanValue(param, value);
    if (v === null || v === undefined) return null;
    out[key] = v;
  }
  return out;
}

/** Full inputs for a run: defaults overlaid with a validated partial set. */
export function cleanInputs(concept, raw) {
  const set = cleanSet(concept, raw ?? {});
  if (!set) return null;
  return { ...Object.fromEntries(concept.params.map((p) => [p.key, p.value])), ...set };
}

/** Collapse whitespace and cap length; anything that is not a string becomes ''. */
export const cleanText = (s, max) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const text = cleanText;

/**
 * Validate a guided activity (built-in, generated by the model, or loaded from a
 * shared link). Steps with unknown or out-of-range settings are dropped, quiz
 * items must have one valid answer. Returns null if nothing usable is left.
 */
export function cleanActivity(concept, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).slice(0, 6).flatMap((s) => {
    const t = text(s?.text, 400);
    if (!t) return [];
    if (s.set === undefined || s.set === null || (typeof s.set === 'object' && Object.keys(s.set).length === 0)) return [{ text: t }];
    const set = cleanSet(concept, s.set);
    return set ? [{ text: t, set }] : [];
  });
  const quiz = (Array.isArray(raw.quiz) ? raw.quiz : []).slice(0, 5).flatMap((q) => {
    const options = (Array.isArray(q?.options) ? q.options : []).map((o) => text(o, 140)).filter(Boolean).slice(0, 4);
    const ok = text(q?.q, 240) && options.length >= 2 && Number.isInteger(q.answer) && q.answer >= 0 && q.answer < options.length;
    return ok ? [{ q: text(q.q, 240), options, answer: q.answer, why: text(q.why, 300) }] : [];
  });
  const title = text(raw.title, 80);
  const goal = text(raw.goal, 240);
  if (!title || !goal || steps.length === 0) return null;
  return { title, goal, steps, quiz };
}
