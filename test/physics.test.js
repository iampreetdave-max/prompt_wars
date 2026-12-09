import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  projectile, projectilePath, pendulum, pendulumSwing, circuit,
  CONCEPTS, conceptById, cleanValue, cleanSet, cleanInputs, cleanActivity, predictionGap,
} from '../public/physics.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

test('projectile: textbook range, height and time on flat ground', () => {
  const r = projectile({ angle: 45, speed: 20, height: 0, gravity: 'earth' });
  near(r.range, 400 / 9.81, 1e-9); // v² sin(2θ) / g
  near(r.maxHeight, 200 / 9.81 / 2, 1e-9);
  near(r.flightTime, (2 * 20 * Math.SQRT1_2) / 9.81, 1e-9);
});

test('projectile: complementary angles land together, 45° wins on flat ground', () => {
  const at = (angle) => projectile({ angle, speed: 25, height: 0, gravity: 'earth' }).range;
  near(at(30), at(60), 1e-9);
  for (const a of [5, 30, 44, 46, 60, 85]) assert.ok(at(45) > at(a));
});

test('projectile: from a height the best angle is below 45°', () => {
  const at = (angle) => projectile({ angle, speed: 10, height: 20, gravity: 'earth' }).range;
  assert.ok(at(35) > at(45));
});

test('projectile: range scales with 1/g on flat ground', () => {
  const p = { angle: 40, speed: 20, height: 0 };
  near(projectile({ ...p, gravity: 'moon' }).range / projectile({ ...p, gravity: 'earth' }).range, 9.81 / 1.62, 1e-9);
});

test('projectile path starts at the launcher and ends on the ground at the range', () => {
  const p = { angle: 60, speed: 15, height: 5, gravity: 'mars' };
  const path = projectilePath(p);
  assert.deepEqual([path[0].x, path[0].y], [0, 5]);
  near(path.at(-1).x, projectile(p).range, 1e-9);
  near(path.at(-1).y, 0, 1e-9);
});

test('pendulum: small swings match 2π√(L/g) and mass does not matter', () => {
  const base = { length: 1, mass: 1, amplitude: 5, gravity: 'earth' };
  near(pendulum(base).period, 2 * Math.PI * Math.sqrt(1 / 9.81), 0.002);
  near(pendulum({ ...base, mass: 5 }).period, pendulum(base).period, 1e-12);
  assert.ok(pendulum({ ...base, mass: 5 }).energy > pendulum(base).energy);
});

test('pendulum: 4× the length doubles the period; 60° is about 7% slower than 10°', () => {
  const p = { mass: 1, amplitude: 10, gravity: 'earth' };
  near(pendulum({ ...p, length: 2 }).period / pendulum({ ...p, length: 0.5 }).period, 2, 1e-9);
  const ratio = pendulum({ ...p, length: 1, amplitude: 60 }).period / pendulum({ ...p, length: 1 }).period;
  assert.ok(ratio > 1.06 && ratio < 1.08, `ratio ${ratio}`);
});

test('pendulum: the RK4 animation agrees with the exact period formula', () => {
  const p = { length: 1.5, mass: 1, amplitude: 70, gravity: 'earth' };
  const { period } = pendulum(p);
  const swing = pendulumSwing(p, period * 1.2);
  // The bob returns to its release angle after one period: find the peak near t = period.
  const late = swing.filter((s) => s.t > period * 0.8);
  const peak = late.reduce((best, s) => (s.theta > best.theta ? s : best));
  near(peak.t, period, 0.01);
  near(peak.theta, 70 * Math.PI / 180, 1e-4);
});

test('circuit: series shares one current, parallel branches add up', () => {
  const s = circuit({ voltage: 12, r1: 10, r2: 30, layout: 'series' });
  near(s.current, 0.3);
  near(s.i1, s.i2);
  near(s.v1 + s.v2, 12);
  const p = circuit({ voltage: 12, r1: 10, r2: 30, layout: 'parallel' });
  near(p.totalResistance, 7.5);
  near(p.current, p.i1 + p.i2);
  near(p.current, 12 / 7.5);
  assert.ok(p.p1 > p.p2); // lower resistance in parallel = brighter
});

test('every concept is complete and its built-in activity passes validation', () => {
  for (const c of CONCEPTS) {
    const inputs = cleanInputs(c, {});
    const out = c.compute(inputs);
    for (const o of c.outputs) assert.ok(Number.isFinite(out[o.key]), `${c.id}.${o.key}`);
    assert.ok(c.outputs.some((o) => o.key === c.predict.key));
    const a = cleanActivity(c, c.activity);
    assert.equal(a.steps.length, c.activity.steps.length, `${c.id} lost a step`);
    assert.equal(a.quiz.length, c.activity.quiz.length, `${c.id} lost a quiz item`);
    assert.equal(c.hints.length, 3);
  }
});

test('predictionGap describes how far off a guess was, in the words students see', () => {
  const c = conceptById('projectile');
  const run = (prediction) => ({ inputs: {}, outputs: { range: 35.3 }, prediction });
  assert.equal(predictionGap(c, run(null)), null);
  assert.equal(predictionGap(c, run(50)).text, '14.7 m too far');
  assert.equal(predictionGap(c, run(50)).pct, '42%');
  assert.equal(predictionGap(c, run(20)).text, '15.3 m short');
  assert.equal(predictionGap(c, run(37)).spotOn, true);
  assert.equal(predictionGap(conceptById('pendulum'), { outputs: { period: 2.01 }, prediction: 1.5 }).text, '0.51 s too fast');
});

test('cleanValue snaps to the control grid and rejects anything outside it', () => {
  const angle = conceptById('projectile').params[0];
  assert.equal(cleanValue(angle, 44.6), 45);
  assert.equal(cleanValue(angle, '30'), 30);
  assert.equal(cleanValue(angle, 90), null);
  assert.equal(cleanValue(angle, Number.NaN), null);
  assert.equal(cleanValue(angle, '1e999'), null);
  const length = conceptById('pendulum').params[0];
  assert.equal(cleanValue(length, 0.30000000000000004), 0.3);
  const planet = conceptById('projectile').params[3];
  assert.equal(cleanValue(planet, 'moon'), 'moon');
  assert.equal(cleanValue(planet, 'pluto'), null);
});

test('cleanSet rejects unknown keys and prototype tricks', () => {
  const c = conceptById('circuit');
  assert.deepEqual(cleanSet(c, { r1: 20 }), { r1: 20 });
  assert.equal(cleanSet(c, { r3: 20 }), null);
  assert.equal(cleanSet(c, JSON.parse('{"__proto__": {"x": 1}}')), null);
  assert.equal(cleanSet(c, [1, 2]), null);
  assert.equal(cleanInputs(c, { layout: 'triangle' }), null);
});

test('cleanActivity drops invalid steps and quiz items from untrusted input', () => {
  const c = conceptById('projectile');
  const a = cleanActivity(c, {
    title: '  Angles  ',
    goal: 'Compare angles',
    steps: [
      { text: 'Set 30°', set: { angle: 30 } },
      { text: 'Set 120°', set: { angle: 120 } },
      { text: 'Set mass', set: { mass: 3 } },
      { text: 'Just observe' },
      { text: '<img src=x onerror=alert(1)>', set: { speed: 10 } },
    ],
    quiz: [
      { q: 'Good?', options: ['a', 'b'], answer: 1, why: 'b' },
      { q: 'Bad answer index', options: ['a', 'b'], answer: 5 },
      { q: 'One option', options: ['a'], answer: 0 },
    ],
  });
  assert.equal(a.title, 'Angles');
  assert.deepEqual(a.steps.map((s) => s.text), ['Set 30°', 'Just observe', '<img src=x onerror=alert(1)>']);
  assert.equal(a.quiz.length, 1);
  assert.equal(cleanActivity(c, { title: 'x', goal: 'y', steps: [] }), null);
  assert.equal(cleanActivity(c, 'nope'), null);
});
