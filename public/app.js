import {
  CONCEPTS, GRAVITY, conceptById, cleanInputs, cleanActivity, formatNumber, formatParam as fmtParam, predictionGap,
  projectilePath, pendulumSwing,
} from './physics.js';

// ---------- tiny DOM helpers (no innerHTML anywhere: all text is set as text) ----------

const $ = (id) => document.getElementById(id);
function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
  return n;
}
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const fmtOut = (o, v) => `${formatNumber(v)} ${o.unit}`;

async function api(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The request failed (${res.status}). Try again.`);
  return data;
}

function busy(btn, on, label) {
  btn.disabled = on;
  btn.setAttribute('aria-busy', String(on));
  if (on) { btn.dataset.label = btn.textContent; btn.textContent = label; } else if (btn.dataset.label) btn.textContent = btn.dataset.label;
}

function say(id, text, warn = false) {
  const n = $(id);
  n.textContent = text;
  n.classList.toggle('warn', warn);
}

// ---------- progress (this browser only) ----------

const PROGRESS_KEY = 'hunch.progress.v1';
const VERDICT_RANK = { not_yet: 1, partial: 2, solid: 3 };
let progress = {};
try { progress = JSON.parse(localStorage.getItem(PROGRESS_KEY)) || {}; } catch { progress = {}; }

function track(id, update) {
  progress[id] = update({ runs: 0, predictions: 0, close: 0, verdict: null, quiz: null, ...progress[id] });
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch { /* private mode: keep it in memory */ }
  renderLibrary();
}
function statusOf(id) {
  const p = progress[id];
  if (!p?.runs) return 'not started';
  if (p.verdict === 'solid' && p.quiz >= 2) return 'understood';
  return 'in progress';
}

// ---------- state ----------

const benches = {};
let concept;
let bench;
const benchFor = (c) => (benches[c.id] ??= {
  inputs: cleanInputs(c, {}), runs: [], chat: [], feedback: null, hintLevel: 0,
  activity: c.activity, fromTeacher: false, step: -1, quizResult: null,
});
const live = () => !$('challenge').checked;
const predicted = () => concept.outputs.find((o) => o.key === concept.predict.key);
const offBy = (run) => (run.prediction == null ? null : (run.prediction - run.outputs[concept.predict.key]) / run.outputs[concept.predict.key]);
function offText(err) {
  if (err == null) return 'no guess';
  if (Math.abs(err) <= 0.1) return 'spot on';
  return `${Math.round(Math.abs(err) * 100)}% too ${err > 0 ? 'high' : 'low'}`;
}
function readPrediction() {
  const raw = $('prediction').value.trim();
  if (raw === '') return null;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 && v <= 1e6 ? v : NaN;
}

// ---------- library ----------

function renderLibrary() {
  const wrap = $('library');
  const topics = [...new Set(CONCEPTS.map((c) => c.topic))];
  wrap.replaceChildren(...topics.map((topic) => h('section', { class: 'topic' },
    h('h3', {}, 'Physics, ', h('b', { text: topic })),
    h('ul', {}, CONCEPTS.filter((c) => c.topic === topic).map((c) => {
      const status = statusOf(c.id);
      return h('li', {}, h('button', {
        type: 'button', class: 'concept-btn', 'aria-current': c.id === concept?.id ? 'true' : null,
        onclick: () => { selectConcept(c.id); closeMenu(); $('bench').focus({ preventScroll: true }); },
      },
      h('span', { class: 'name', text: c.title }),
      h('span', { class: 'sub' }, `${c.difficulty}, `, h('span', { class: status === 'understood' ? 'status-understood' : '', text: status }))));
    }))),
  ), h('section', { class: 'topic' },
    h('h3', {}, 'Coming soon'),
    h('ul', {}, COMING_SOON.map(([name, sub]) => h('li', {},
      h('div', { class: 'concept-btn soon', 'aria-disabled': 'true' },
        h('span', { class: 'name', text: name }),
        h('span', { class: 'sub', text: sub })))))));
}

/** Planned experiments, shown so visitors see where the lab is going. Not clickable. */
const COMING_SOON = [
  ['Air resistance and wind', 'Motion: why 45° stops being the best angle'],
  ['Collisions and momentum', 'Motion: bouncy and sticky crashes'],
  ['Waves on a string', 'Waves: frequency, wavelength and speed'],
  ['Magnets and motors', 'Electricity: how a current makes a force'],
];

// ---------- concept + controls ----------

function selectConcept(id, { activity, fromTeacher = false } = {}) {
  stopAnimation();
  concept = conceptById(id);
  bench = benchFor(concept);
  if (activity) Object.assign(bench, { activity, fromTeacher, step: -1, quizResult: null });
  $('conceptTitle').textContent = concept.title;
  $('conceptSummary').textContent = concept.summary;
  $('conceptMeta').textContent = `${concept.subject}, ${concept.topic}. ${concept.difficulty}. ${concept.assumptions}`;
  document.title = `${concept.title}: Hunch`;
  $('predictionLabel').textContent = concept.predict.question;
  $('predictionUnit').textContent = predicted().unit;
  $('prediction').value = '';
  say('runMessage', '');
  renderLibrary();
  renderParams();
  renderActivity();
  renderRuns();
  renderChat();
  renderFeedback();
  renderQuiz();
  rest = { current: bench.runs.at(-1) ?? null };
  onInputsChanged();
}

// ---------- controls: sliders, a draggable protractor, picture chips ----------

const widgets = {};
const fillOf = (p, v) => `${((v - p.min) / (p.max - p.min)) * 100}%`;

function renderParams() {
  $('params').replaceChildren(...concept.params.map((p) => {
    const id = `p-${p.key}`;
    if (p.options) {
      const icons = p.options.some((o) => o.icon);
      return h('div', { class: 'param param-wide' }, h('fieldset', {},
        h('legend', { text: p.label }),
        h('div', { class: icons ? 'chips with-icons' : 'chips' }, p.options.map((o) => {
          const [name, detail] = o.label.replace(/\)$/, '').split(' (');
          return h('label', {},
            h('input', { type: 'radio', name: id, value: o.value, checked: bench.inputs[p.key] === o.value, onchange: () => setInput(p.key, o.value) }),
            h('span', {},
              o.icon ? h('img', { src: o.icon, alt: '', width: 30, height: 30 }) : null,
              h('b', { text: name }),
              detail ? h('small', { text: detail }) : null));
        }))));
    }
    const value = fmtParam(p, bench.inputs[p.key]);
    const dial = p.ui?.startsWith('protractor'); // an SVG slider: named by aria-label, not by <label for>
    const head = h('label', { for: dial ? null : id }, h('span', { text: p.label }), h('output', { id: `${id}-out`, for: id, text: value }));
    if (dial) {
      const w = protractor(p, id, bench.inputs[p.key], (v) => setInput(p.key, v));
      widgets[p.key] = w;
      return h('div', { class: 'param param-protractor' }, head, w.el);
    }
    widgets[p.key] = null;
    const input = h('input', {
      type: 'range', id, min: p.min, max: p.max, step: p.step, value: bench.inputs[p.key], 'aria-valuetext': value,
      class: p.ui === 'rocket' ? 'rocket' : null,
      oninput: (e) => setInput(p.key, Number(e.target.value)),
    });
    input.style.setProperty('--fill', fillOf(p, bench.inputs[p.key]));
    return h('div', { class: 'param' }, head, input);
  }));
}

function setInput(key, value) {
  bench.inputs = cleanInputs(concept, { ...bench.inputs, [key]: value }) ?? bench.inputs;
  const p = concept.params.find((x) => x.key === key);
  if (!p.options) {
    const text = fmtParam(p, bench.inputs[key]);
    $(`p-${key}-out`).textContent = text;
    const el = $(`p-${key}`);
    el.setAttribute('aria-valuetext', text);
    if (widgets[key]) widgets[key].set(bench.inputs[key]);
    else el.style.setProperty('--fill', fillOf(p, bench.inputs[key]));
  }
  onInputsChanged();
}

/**
 * A protractor you can drag (or use with arrow keys). "protractor" measures from the
 * ground up (launch angle); "protractor-down" measures from straight down (pendulum release).
 */
function protractor(p, id, value, onChange) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = (tag, attrs = {}) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const down = p.ui === 'protractor-down';
  const R = 100;
  const C = down ? { x: 16, y: 14 } : { x: 16, y: 120 };
  const at = (deg, r = R) => {
    const a = (deg * Math.PI) / 180;
    return down ? { x: C.x + r * Math.sin(a), y: C.y + r * Math.cos(a) } : { x: C.x + r * Math.cos(a), y: C.y - r * Math.sin(a) };
  };
  const sector = (deg, r) => { const a = at(0, r); const b = at(deg, r); return `M${C.x} ${C.y}L${a.x} ${a.y}A${r} ${r} 0 0 0 ${b.x} ${b.y}Z`; };
  const svg = s('svg', {
    id, viewBox: down ? '0 0 136 128' : '0 0 136 134', class: 'protractor', role: 'slider', tabindex: '0',
    'aria-label': p.label, 'aria-valuemin': p.min, 'aria-valuemax': p.max,
  });
  svg.append(s('path', { d: sector(90, R), class: 'p-body' }));
  const fill = s('path', { class: 'p-fill' });
  svg.append(fill);
  for (let d = 0; d <= 90; d += 5) {
    const major = d % 15 === 0;
    const a = at(d, R - (major ? 13 : 7));
    const b = at(d, R);
    svg.append(s('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: major ? 'p-tick major' : 'p-tick' }));
    if (major && d > 0 && d < 90) {
      const t = at(d, R + 13);
      const label = s('text', { x: t.x, y: t.y + 3.5, class: 'p-num' });
      label.textContent = String(d);
      svg.append(label);
    }
  }
  const arm = s('line', { x1: C.x, y1: C.y, class: 'p-arm' });
  const knob = s('circle', { r: 8, class: 'p-knob' });
  svg.append(arm, s('circle', { cx: C.x, cy: C.y, r: 4, class: 'p-pin' }), knob);

  const set = (v) => {
    fill.setAttribute('d', sector(v, R - 1));
    const end = at(v, R + 4);
    arm.setAttribute('x2', end.x); arm.setAttribute('y2', end.y);
    const k = at(v, R + 4);
    knob.setAttribute('cx', k.x); knob.setAttribute('cy', k.y);
    svg.setAttribute('aria-valuenow', v);
    svg.setAttribute('aria-valuetext', fmtParam(p, v));
  };
  const clamp = (v) => Math.min(p.max, Math.max(p.min, Math.round(v / p.step) * p.step));
  const fromPointer = (e) => {
    const m = svg.getScreenCTM();
    if (!m) return;
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const deg = (down ? Math.atan2(q.x - C.x, q.y - C.y) : Math.atan2(C.y - q.y, q.x - C.x)) * (180 / Math.PI);
    onChange(clamp(deg));
  };
  svg.addEventListener('pointerdown', (e) => { svg.setPointerCapture(e.pointerId); svg.focus(); fromPointer(e); });
  svg.addEventListener('pointermove', (e) => { if (svg.hasPointerCapture(e.pointerId)) fromPointer(e); });
  svg.addEventListener('keydown', (e) => {
    const cur = bench.inputs[p.key];
    const next = { ArrowUp: cur + p.step, ArrowRight: cur + p.step, ArrowDown: cur - p.step, ArrowLeft: cur - p.step, PageUp: cur + 10, PageDown: cur - 10, Home: p.min, End: p.max }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onChange(clamp(next));
  });
  set(value);
  return { el: svg, set };
}

function applySet(set) {
  bench.inputs = cleanInputs(concept, { ...bench.inputs, ...set }) ?? bench.inputs;
  renderParams();
  onInputsChanged();
  $('prediction').focus();
  say('runMessage', live() ? 'Settings ready. Run it to log the result.' : 'Settings ready. Make your prediction, then run.');
}

/** Challenge mode hides results until the run; live mode updates them as the sliders move. */
function onInputsChanged() {
  if (live()) {
    const run = { inputs: { ...bench.inputs }, outputs: concept.compute(bench.inputs), prediction: null };
    renderReadouts(run, 'Live result');
    setCaption(captionFor(run));
    rest = { current: run };
  } else {
    renderReadouts(bench.runs.at(-1) ?? null, 'Last run');
    setCaption(bench.runs.length ? captionFor(bench.runs.at(-1)) : 'Set up the experiment, predict, then run it.');
    rest = { current: null };
  }
  // Announce results after a run, not on every slider step in live mode.
  $('caption').setAttribute('aria-live', live() ? 'off' : 'polite');
  if (!anim) drawRest();
}

function renderReadouts(run, label) {
  $('readouts').setAttribute('aria-label', run ? label : 'No results yet');
  $('readouts').replaceChildren(...concept.outputs.map((o) => h('div', { class: run ? '' : 'empty' },
    h('dt', { text: o.label }),
    h('dd', {}, run ? formatNumber(run.outputs[o.key]) : 'run to see', run ? h('small', { text: o.unit }) : null))));
}

function captionFor(run) {
  const i = run.inputs;
  const o = run.outputs;
  const f = (key) => fmtParam(concept.params.find((p) => p.key === key), i[key]);
  const out = (key) => fmtOut(concept.outputs.find((x) => x.key === key), o[key]);
  let text;
  if (concept.id === 'projectile') {
    text = `Launched at ${f('angle')} and ${f('speed')} from ${f('height')} on ${f('gravity')}: it landed ${out('range')} away after ${out('flightTime')}, peaking at ${out('maxHeight')}.`;
  } else if (concept.id === 'pendulum') {
    text = `A ${f('length')} string with a ${f('mass')} bob, released at ${f('amplitude')} on ${f('gravity')}: one full swing takes ${out('period')}.`;
  } else {
    text = `${f('voltage')} battery with bulbs of ${f('r1')} and ${f('r2')} in ${i.layout}: ${out('current')} flows from the battery; bulb A carries ${out('i1')} and bulb B ${out('i2')}.`;
  }
  const gap = predictionGap(concept, run);
  if (gap) text += ` You guessed ${fmtOut(predicted(), run.prediction)}: ${gap.spotOn ? 'spot on' : `${gap.text} (${gap.pct} off)`}.`;
  return text;
}

function setCaption(text) {
  $('caption').textContent = text;
  $('stage').setAttribute('aria-label', text);
  $('stage3d').setAttribute('aria-label', text);
}

// ---------- running an experiment ----------

function runExperiment(e) {
  e.preventDefault();
  const prediction = readPrediction();
  if (Number.isNaN(prediction)) return say('runMessage', 'Your prediction needs to be a number, like 12.5.', true);
  if (!live() && prediction == null) {
    $('prediction').focus();
    return say('runMessage', 'Make a prediction first. A rough guess is fine.', true);
  }
  const run = { inputs: { ...bench.inputs }, outputs: concept.compute(bench.inputs), prediction };
  bench.runs.push(run);
  if (bench.runs.length > 30) bench.runs.shift();
  const err = offBy(run);
  track(concept.id, (p) => ({
    ...p, runs: p.runs + 1, predictions: p.predictions + (prediction == null ? 0 : 1), close: p.close + (err != null && Math.abs(err) <= 0.1 ? 1 : 0),
  }));
  $('prediction').value = '';
  renderReadouts(run, 'Last run');
  setCaption(captionFor(run));
  renderRuns();
  const gap = predictionGap(concept, run);
  say('runMessage', !gap ? 'Run logged. What do you notice?'
    : gap.spotOn ? 'Spot on! Your guess was within 10%. Can you explain why it works?'
      : `Your guess was ${gap.text} (${gap.pct} off). Now explain what happened in the notebook.`);
  $('runMessage').classList.toggle('spot-on', Boolean(gap?.spotOn));
  showTab('explainSec', { nudge: true }); // the next step of the loop
  replay(run);
}

/** Show a run: scroll the experiment into view and animate it. */
function replay(run) {
  rest = { current: run };
  reveal(document.querySelector('.stage-frame'));
  animate(run);
}

/** Bring a result into view, gently, if it is not already visible. */
function reveal(el) {
  const r = el.getBoundingClientRect();
  if (r.top >= 0 && r.bottom <= window.innerHeight) return;
  el.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'center' });
}

function renderRuns() {
  const rows = bench.runs.map((r, i) => {
    const err = offBy(r);
    return h('tr', {},
      h('td', { text: String(i + 1) }),
      h('td', { text: concept.params.map((p) => fmtParam(p, r.inputs[p.key])).join(', ') }),
      h('td', { class: 'guess', text: r.prediction == null ? '' : fmtOut(predicted(), r.prediction) }),
      h('td', { text: fmtOut(predicted(), r.outputs[concept.predict.key]) }),
      h('td', { class: err == null ? '' : Math.abs(err) <= 0.1 ? 'close-yes' : 'close-no', text: offText(err) }));
  });
  $('runsTable').tBodies[0].replaceChildren(...rows.reverse());
  $('runsTable').hidden = rows.length === 0;
  $('runsEmpty').hidden = rows.length > 0;
  $('replayBtn').disabled = rows.length === 0;

  // Learning you can see: how far off each guess was, oldest to newest.
  const gaps = bench.runs.map((r) => predictionGap(concept, r)).filter(Boolean).slice(-5);
  $('trend').hidden = gaps.length < 2;
  if (gaps.length >= 2) {
    const first = Math.abs(gaps[0].ratio);
    const last = Math.abs(gaps.at(-1).ratio);
    $('trend').replaceChildren(
      h('span', { class: 'label', text: 'Your guesses: ' }),
      gaps.map((g) => (g.spotOn ? 'spot on' : `${g.pct} off`)).join(' → '),
      ...(last < first ? [h('b', { class: 'better', text: ' Getting closer.' })] : [])); // replaceChildren would print a null
  }
}

// ---------- canvas drawing ----------

const canvas = $('stage');
const ctx = canvas.getContext('2d');
const C = { page: '#fbfcf7', grid: 'rgba(62,112,74,0.13)', gridMajor: 'rgba(62,112,74,0.30)', ink: '#1b2e55', ink2: '#3b5578', faded: 'rgba(27,46,85,0.28)', graphite: '#575b63', red: '#b0302b', marker: '#f2d65a' };
const FONT = 'Lexend, system-ui, sans-serif';
const HAND = 'Kalam, "Comic Sans MS", cursive';
let W = 0;
let H = 0;
let anim = null;
let rest = { current: null };

// The 3D view loads on demand; the 2D canvas is the "Diagram" view and the fallback when WebGL is missing.
const canvas3d = $('stage3d');
let view = '2d';
let stage3d = null;
const BOUNCE_SECONDS = 0.9; // matches scene3d.js: the 3D ball bounces after landing

async function init3D() {
  try {
    const m = await import('./scene3d.js');
    stage3d = m.createStage3D(canvas3d);
    $('viewToggle').hidden = false;
    setView('3d');
  } catch (err) {
    console.warn('3D view unavailable, showing the diagram instead.', err);
  }
}

function setView(v) {
  view = v;
  canvas.hidden = v === '3d';
  canvas3d.hidden = v !== '3d';
  $('dragHint').hidden = v !== '3d';
  $('view3d').setAttribute('aria-pressed', String(v === '3d'));
  $('view2d').setAttribute('aria-pressed', String(v !== '3d'));
  resize();
}

function resize() {
  const r = (view === '3d' ? canvas3d : canvas).getBoundingClientRect();
  W = r.width;
  H = r.height;
  if (view === '3d') {
    stage3d.resize(W, H);
  } else {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (!anim) drawRest();
}

function frame(current, t) {
  if (!concept || W === 0) return;
  const f = {
    inputs: bench.inputs, runs: bench.runs, current, t,
    prediction: current ? current.prediction : (Number.isFinite(readPrediction()) ? readPrediction() : null),
  };
  if (view === '3d') return stage3d.draw(concept.id, f);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = C.page;
  ctx.fillRect(0, 0, W, H);
  ({ projectile: drawProjectile, pendulum: drawPendulum, circuit: drawCircuit })[concept.id](f);
}
const drawRest = () => frame(rest.current, Infinity);

function animDuration(run) {
  if (concept.id === 'projectile') return Math.min(3, Math.max(1.2, run.outputs.flightTime)) + (view === '3d' ? BOUNCE_SECONDS : 0);
  if (concept.id === 'pendulum') return Math.min(8, 2.2 * run.outputs.period);
  return 5;
}

function animate(run) {
  stopAnimation();
  if (reduceMotion.matches) return drawRest();
  const start = performance.now();
  const duration = animDuration(run);
  const tick = (now) => {
    const t = Math.max(0, (now - start) / 1000); // rAF timestamps can predate `start` by a frame
    if (t >= duration) { anim = null; drawRest(); return; }
    frame(run, t);
    anim = requestAnimationFrame(tick);
  };
  anim = requestAnimationFrame(tick);
}
function stopAnimation() { if (anim) cancelAnimationFrame(anim); anim = null; }

/** Axis labels: nice steps need no trailing zeros. */
const tick = (v) => String(Number(v.toPrecision(6)));

function niceStep(x) {
  const p = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= x);
}

function line(x1, y1, x2, y2) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
function text(str, x, y, { font = `400 13px ${FONT}`, color = C.ink, align = 'left', base = 'alphabetic' } = {}) {
  ctx.font = font; ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.textBaseline = base;
  // Keep every label inside the frame, whatever the scale.
  const w = ctx.measureText(str).width;
  const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.fillText(str, Math.max(4, Math.min(W - w - 4, left)), y);
}
const pencil = () => { ctx.strokeStyle = C.graphite; ctx.lineWidth = 2.5; ctx.setLineDash([6, 4]); };
const ink = (w = 2.5) => { ctx.strokeStyle = C.ink; ctx.lineWidth = w; ctx.setLineDash([]); };

/** Graph paper: minor squares every `step` px, a darker line every 5. Origin sets where lines align. */
function graphPaper(step, ox = 0, oy = 0) {
  ctx.lineWidth = 1; ctx.setLineDash([]);
  const i0 = Math.ceil(-ox / step);
  const i1 = Math.floor((W - ox) / step);
  for (let i = i0; i <= i1; i++) { ctx.strokeStyle = i % 5 === 0 ? C.gridMajor : C.grid; line(ox + i * step, 0, ox + i * step, H); }
  const j0 = Math.ceil((oy - H) / step);
  const j1 = Math.floor(oy / step);
  for (let j = j0; j <= j1; j++) { ctx.strokeStyle = j % 5 === 0 ? C.gridMajor : C.grid; line(0, oy - j * step, W, oy - j * step); }
}

let fit2d = null; // metres shown across and up the diagram; kept between settings changes
function drawProjectile({ inputs, runs, current, t, prediction }) {
  const pad = { l: 48, r: 26, t: 26, b: 42 };
  const shown = runs.slice(-4);
  const all = current && !shown.includes(current) ? [...shown, current] : shown;
  const setup = current ? current.inputs : inputs;
  const g = GRAVITY[setup.gravity];
  // Same rule as the 3D view: the zoom holds while settings change and re-fits on a run.
  if (current || !fit2d) {
    fit2d = {
      x: Math.max(10, prediction ?? 0, ...all.map((r) => r.outputs.range), current ? 0 : setup.speed ** 2 / g),
      y: Math.max(4, setup.height + 1, ...all.map((r) => r.outputs.maxHeight)),
    };
  } else {
    fit2d = { x: Math.max(fit2d.x, (prediction ?? 0) * 1.05), y: Math.max(fit2d.y, setup.height + 1) };
  }
  const maxX = fit2d.x;
  const maxY = fit2d.y;
  const s = Math.min((W - pad.l - pad.r) / (maxX * 1.06), (H - pad.t - pad.b) / (maxY * 1.12));
  const X = (x) => pad.l + x * s;
  const Y = (y) => H - pad.b - y * s;
  const major = niceStep(maxX / 6);
  const minorPx = (major / 5) * s;
  graphPaper(minorPx >= 6 ? minorPx : major * s, X(0), Y(0));

  // axes and scale
  ink(2); line(0, Y(0), W, Y(0));
  for (let x = 0; X(x) < W - 10; x += major) text(x === 0 ? '0' : `${tick(x)} m`, X(x), Y(0) + 18, { align: 'center', color: C.graphite });
  for (let y = major; Y(y) > 12; y += major) text(`${tick(y)} m`, X(0) - 6, Y(y) + 4, { align: 'right', color: C.graphite });

  // launch tower
  ctx.fillStyle = C.ink2; ctx.fillRect(X(0) - 6, Y(setup.height), 6, setup.height * s);

  // earlier runs, faded ink
  for (const r of shown) {
    if (r === current) continue;
    ctx.strokeStyle = C.faded; ctx.lineWidth = 2; ctx.setLineDash([]);
    pathOf(r, X, Y, Infinity);
    if (!current || Math.abs(X(r.outputs.range) - X(current.outputs.range)) > 44) {
      text(`${formatNumber(r.outputs.range)} m`, X(r.outputs.range), Y(0) - 8, { align: 'center', color: C.graphite, font: `400 12px ${FONT}` });
    }
  }

  // aim arrow for the set-up shot
  const a = (setup.angle * Math.PI) / 180;
  const len = Math.min(90, 22 + setup.speed * 1.6);
  const ax = X(0) + Math.cos(a) * len;
  const ay = Y(setup.height) - Math.sin(a) * len;
  if (!current || t < Infinity) {
    ink(2); line(X(0), Y(setup.height), ax, ay);
    ctx.beginPath(); ctx.moveTo(ax, ay);
    ctx.lineTo(ax - 9 * Math.cos(a - 0.4), ay + 9 * Math.sin(a - 0.4));
    ctx.lineTo(ax - 9 * Math.cos(a + 0.4), ay + 9 * Math.sin(a + 0.4)); ctx.closePath(); ctx.fillStyle = C.ink; ctx.fill();
    text(`${setup.angle}°, ${setup.speed} m/s`, ax + 8, ay - 4, { font: `400 16px ${HAND}`, color: C.ink2 });
  }

  // your prediction: a pencilled ghost ball where you think it lands
  if (prediction != null) {
    const px = X(prediction);
    ctx.beginPath(); ctx.arc(px, Y(0) - 7, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(138,156,194,0.45)'; ctx.fill();
    pencil(); ctx.stroke(); ctx.setLineDash([]);
    text(`your guess ${formatNumber(prediction)} m`, px, Y(0) - 22, { font: `400 16px ${HAND}`, color: C.graphite, align: 'center' });
  }

  // this run, in ink
  if (current) {
    const flight = current.outputs.flightTime;
    const simT = t === Infinity ? Infinity : (t / animDuration(current)) * flight;
    ink(3);
    const end = pathOf(current, X, Y, simT);
    ctx.beginPath(); ctx.arc(end.x, end.y, 7, 0, Math.PI * 2); ctx.fillStyle = C.ink; ctx.fill();
    if (simT === Infinity) {
      const top = { x: X(Math.cos(a) * current.inputs.speed * (Math.sin(a) * current.inputs.speed / g)), y: Y(current.outputs.maxHeight) };
      ctx.strokeStyle = C.ink2; ctx.lineWidth = 1; ctx.setLineDash([2, 3]); line(top.x, top.y, top.x, Y(0));
      ctx.setLineDash([]);
      text(`peak ${formatNumber(current.outputs.maxHeight)} m`, top.x + 6, top.y - 8, { font: `700 13px ${FONT}` });
      text(`landed ${formatNumber(current.outputs.range)} m`, X(current.outputs.range), Y(0) + 34, { font: `700 14px ${FONT}`, align: 'center' });
      // the gap between guess and landing, as a dimension line above the ground
      const gap = predictionGap(concept, current);
      if (gap && !gap.spotOn) {
        const a = X(current.prediction);
        const b = X(current.outputs.range);
        const y = Y(0) - 40;
        ctx.strokeStyle = C.red; ctx.lineWidth = 2; ctx.setLineDash([]);
        line(a, y, b, y); line(a, y - 6, a, y + 6); line(b, y - 6, b, y + 6);
        text(`${gap.text} (${gap.pct})`, (a + b) / 2, y - 8, { font: `700 13px ${FONT}`, color: C.red, align: 'center' });
      } else if (gap) {
        text('spot on!', X(current.outputs.range), Y(0) - 40, { font: `700 15px ${FONT}`, color: '#2c6a3a', align: 'center' });
      }
    }
  }
}

function pathOf(run, X, Y, simT) {
  const pts = projectilePath(run.inputs);
  ctx.beginPath();
  let last = pts[0];
  ctx.moveTo(X(last.x), Y(last.y));
  for (const p of pts) {
    if (p.t > simT) break;
    ctx.lineTo(X(p.x), Y(p.y));
    last = p;
  }
  ctx.stroke();
  return { x: X(last.x), y: Y(last.y) };
}

const swingCache = new WeakMap();
function swingAt(run, t) {
  let s = swingCache.get(run);
  if (!s) {
    const span = 2.2 * run.outputs.period;
    s = { dt: span / 2400, pts: pendulumSwing(run.inputs, span, span / 2400), span };
    swingCache.set(run, s);
  }
  return s;
}

function drawPendulum({ inputs, current, t, prediction }) {
  graphPaper(24, 0, H);
  const setup = current ? current.inputs : inputs;
  // Wide canvas: pendulum on the left, time trace on the right. Narrow: stacked.
  const wide = W >= 520;
  const top = 26;
  const gx0 = wide ? W * 0.46 + 30 : 52;
  const gx1 = W - 20;
  const gy0 = wide ? 44 : H - Math.min(150, Math.max(92, H * 0.32));
  const gy1 = H - 50;
  const scale = ((wide ? H : gy0) - top - 36) / 3.1;
  const px = wide ? W * 0.23 : W / 2;
  const L = setup.length * scale;
  const A = (setup.amplitude * Math.PI) / 180;

  let theta = A;
  const swing = current ? swingAt(current) : null;
  if (swing && t !== Infinity) theta = swing.pts[Math.min(swing.pts.length - 1, Math.round(t / swing.dt))].theta;

  // ceiling, guide lines
  ink(3); line(px - 60, top, px + 60, top);
  ctx.lineWidth = 1.5;
  for (let x = px - 56; x <= px + 56; x += 10) line(x, top, x + 7, top - 8);
  ctx.strokeStyle = C.ink2; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
  line(px, top, px, top + L + 18);
  ctx.beginPath(); ctx.arc(px, top, L, Math.PI / 2 - A, Math.PI / 2 + A); ctx.stroke();
  ctx.setLineDash([]);
  text(`${setup.amplitude}°`, px + 10, top + 34, { font: `400 16px ${HAND}`, color: C.ink2 });

  // string and bob
  const bx = px + L * Math.sin(theta);
  const by = top + L * Math.cos(theta);
  ink(2); line(px, top, bx, by);
  const r = 7 + 11 * Math.cbrt(setup.mass / 5);
  ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fillStyle = C.ink; ctx.fill();
  text(`${setup.mass.toFixed(1)} kg`, bx + r + 6, by + 4, { font: `400 15px ${HAND}`, color: C.ink2 });
  text(`${setup.length.toFixed(1)} m`, (px + bx) / 2 - 10, (top + by) / 2, { font: `400 15px ${HAND}`, color: C.ink2, align: 'right' });

  // angle-time trace
  const mid = (gy0 + gy1) / 2;
  ctx.fillStyle = 'rgba(251,252,247,0.88)'; ctx.fillRect(gx0 - 10, gy0 - 26, gx1 - gx0 + 20, gy1 - gy0 + 70);
  ink(1.5); line(gx0, mid, gx1, mid); line(gx0, gy0, gx0, gy1);
  text('angle', gx0 - 6, gy0 + 4, { align: 'right', color: C.graphite, font: `400 12px ${FONT}` });
  if (!swing) {
    text('Run it to trace the swing over time', (gx0 + gx1) / 2, mid - 12, { font: `400 16px ${HAND}`, color: C.graphite, align: 'center' });
    if (prediction != null) text(`your guess: ${formatNumber(prediction)} s per swing`, (gx0 + gx1) / 2, mid + 24, { font: `400 16px ${HAND}`, color: C.graphite, align: 'center' });
    return;
  }
  const T = current.outputs.period;
  const xs = (time) => gx0 + (time / swing.span) * (gx1 - gx0);
  const ys = (th) => mid - (th / A) * ((gy1 - gy0) / 2) * 0.9;
  for (let k = 0; k * major(swing.span) <= swing.span; k++) {
    const tt = k * major(swing.span);
    text(`${tick(tt)} s`, xs(tt), gy1 + 18, { align: 'center', color: C.graphite, font: `400 12px ${FONT}` });
  }
  ink(2.5);
  ctx.beginPath();
  for (const p of swing.pts) {
    if (p.t > t) break;
    if (p.t === 0) ctx.moveTo(xs(0), ys(p.theta)); else ctx.lineTo(xs(p.t), ys(p.theta));
  }
  ctx.stroke();
  for (const n of [1, 2]) {
    if (n * T > Math.min(t, swing.span)) break;
    ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; line(xs(n * T), gy0, xs(n * T), gy1);
    if (n === 1) text(`one swing = ${formatNumber(T)} s`, xs(T), gy0 - 10, { font: `700 13px ${FONT}`, align: 'center' });
  }
  if (prediction != null) {
    const x = xs(Math.min(prediction, swing.span));
    pencil(); line(x, gy0, x, gy1); ctx.setLineDash([]);
    text(prediction > swing.span ? `your guess ${formatNumber(prediction)} s, off the chart` : `your guess ${formatNumber(prediction)} s`, x, gy1 + 38, { font: `400 15px ${HAND}`, color: C.graphite, align: 'center' });
  }
}
const major = (span) => niceStep(span / 6);

function drawCircuit({ inputs, current, t, prediction }) {
  graphPaper(24, 0, H);
  const setup = current ? current.inputs : inputs;
  const out = current?.outputs;
  const x0 = Math.max(70, W * 0.14);
  const x1 = W - Math.max(70, W * 0.14);
  const y0 = Math.max(40, H * 0.16);
  const y1 = H - Math.max(40, H * 0.16);
  const yb = (y0 + y1) / 2;
  const xa = (x0 + x1) / 2;
  const series = setup.layout === 'series';

  // wire segments with the current each one carries (conventional current, out of +)
  const P = (x, y) => ({ x, y });
  const segs = series
    ? [[P(x0, yb - 14), P(x0, y0)], [P(x0, y0), P(x1, y0)], [P(x1, y0), P(x1, y1)], [P(x1, y1), P(x0, y1)], [P(x0, y1), P(x0, yb + 14)]].map((s) => [...s, out?.current])
    : [[P(x0, yb - 14), P(x0, y0), out?.current], [P(x0, y0), P(xa, y0), out?.current], [P(xa, y0), P(x1, y0), out?.i2],
      [P(xa, y0), P(xa, y1), out?.i1], [P(x1, y0), P(x1, y1), out?.i2], [P(x1, y1), P(xa, y1), out?.i2],
      [P(xa, y1), P(x0, y1), out?.current], [P(x0, y1), P(x0, yb + 14), out?.current]];
  ink(3);
  for (const [a, b] of segs) line(a.x, a.y, b.x, b.y);

  // moving charge: speed on a log scale so both tiny and huge currents stay readable
  if (out) {
    const time = t === Infinity ? 5 : t;
    ctx.fillStyle = C.red;
    for (const [a, b, amps] of segs) {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const speed = 25 + 60 * Math.log10(1 + amps * 10);
      const gap = 26;
      for (let d = (time * speed) % gap; d < len; d += gap) {
        ctx.beginPath(); ctx.arc(a.x + ((b.x - a.x) * d) / len, a.y + ((b.y - a.y) * d) / len, 3, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  // battery
  ctx.fillStyle = C.page; ctx.fillRect(x0 - 22, yb - 14, 44, 28);
  ink(3); line(x0 - 20, yb - 8, x0 + 20, yb - 8);
  ink(5); line(x0 - 10, yb + 8, x0 + 10, yb + 8);
  text('+', x0 + 26, yb - 4, { font: `700 16px ${FONT}` });
  text(`${setup.voltage} V`, x0 - 28, yb + 5, { font: `700 15px ${FONT}`, align: 'right' });

  // bulbs
  const bulbA = series ? P((x0 + x1) / 2, y0) : P(xa, yb);
  const bulbB = series ? P(x1, yb) : P(x1, yb);
  bulb(bulbA, 'A', setup.r1, out?.i1, out?.p1);
  bulb(bulbB, 'B', setup.r2, out?.i2, out?.p2);

  if (out) {
    text(`${formatNumber(out.current)} A from the battery`, x0 + 14, y1 - 12, { font: `700 14px ${FONT}` });
  }
  if (prediction != null) {
    text(`your guess ${formatNumber(prediction)} A`, x0 + 14, y1 + 26, { font: `400 16px ${HAND}`, color: C.graphite });
  }
}

function bulb(c, name, ohms, amps, watts) {
  const glow = watts == null ? 0 : Math.min(1, Math.log10(1 + watts) / 2);
  if (glow > 0.01) {
    const g = ctx.createRadialGradient(c.x, c.y, 4, c.x, c.y, 18 + 40 * glow);
    g.addColorStop(0, `rgba(242,214,90,${0.25 + 0.7 * glow})`);
    g.addColorStop(1, 'rgba(242,214,90,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, 18 + 40 * glow, 0, Math.PI * 2); ctx.fill();
  }
  ctx.beginPath(); ctx.arc(c.x, c.y, 17, 0, Math.PI * 2);
  ctx.fillStyle = glow > 0.01 ? `rgba(242,214,90,${0.35 + 0.65 * glow})` : C.page; ctx.fill();
  ink(2.5); ctx.stroke();
  ctx.lineWidth = 2; line(c.x - 9, c.y - 9, c.x + 9, c.y + 9); line(c.x - 9, c.y + 9, c.x + 9, c.y - 9);
  const onRight = c.x < W * 0.7; // labels go on whichever side has room
  const lx = onRight ? c.x + 24 : c.x - 24;
  const align = onRight ? 'left' : 'right';
  text(`${name}: ${ohms} Ω`, lx, c.y - 6, { font: `700 14px ${FONT}`, align });
  if (amps != null) text(`${formatNumber(amps)} A, ${formatNumber(watts)} W`, lx, c.y + 12, { font: `400 13px ${FONT}`, color: C.ink2, align });
}

// ---------- notebook: activity ----------

function renderActivity() {
  const a = bench.activity;
  $('activityFrom').hidden = !bench.fromTeacher;
  $('activityTitle').textContent = a.title;
  $('activityGoal').textContent = a.goal;
  $('activitySteps').replaceChildren(...a.steps.map((s, i) => h('li', { class: i === bench.step ? 'current' : '', 'aria-current': i === bench.step ? 'step' : null },
    h('p', { text: s.text }),
    s.set ? h('button', {
      type: 'button', class: 'btn btn-quiet',
      onclick: () => { bench.step = i; renderActivity(); applySet(s.set); },
    }, 'Set this up') : null)));
}

// ---------- notebook: explanation feedback ----------

const VERDICT_TEXT = { solid: 'Solid reasoning', partial: 'Getting there', not_yet: 'Not there yet' };

function suggestion(next) {
  if (!next) return null;
  const parts = Object.entries(next.set).map(([k, v]) => {
    const p = concept.params.find((x) => x.key === k);
    return `${p.label.toLowerCase()} to ${fmtParam(p, v)}`;
  });
  return h('div', {},
    h('button', { type: 'button', class: 'btn btn-quiet try', onclick: () => applySet(next.set) }, `Try this next: set ${parts.join(' and ')}`),
    next.why ? h('p', { class: 'help', text: next.why }) : null);
}

function renderFeedback() {
  const f = bench.feedback;
  if (!f) return $('feedback').replaceChildren();
  const mixups = f.misconceptions.map((id) => concept.misconceptions.find((m) => m.id === id)?.text).filter(Boolean);
  $('feedback').replaceChildren(...[
    h('p', { class: `verdict ${f.verdict ?? ''}`, text: f.verdict ? VERDICT_TEXT[f.verdict] : 'A hint to get you going' }),
    f.gotRight ? h('p', {}, h('span', { class: 'label', text: 'What you got right: ' }), f.gotRight) : null,
    f.lookAgain ? h('p', {}, h('span', { class: 'label', text: f.verdict === 'solid' ? 'Go further: ' : 'Look again: ' }), f.lookAgain) : null,
    f.hint ? h('p', {}, h('span', { class: 'label', text: 'Think about: ' }), f.hint) : null,
    ...mixups.map((m) => h('p', { class: 'mixup', text: `A common mix-up: “${m}”` })),
    suggestion(f.next),
    f.source === 'offline' ? h('p', { class: 'source', text: 'Built-in hint. The AI lab partner is unavailable right now.' }) : null,
    h('button', { type: 'button', class: 'btn btn-quiet try', onclick: () => printReport() }, 'Save my lab report (PDF)'),
  ].filter(Boolean));
}

async function explain(e) {
  e.preventDefault();
  if (!bench.runs.length) return renderError('feedback', 'Run the experiment first, then explain what you saw.');
  const btn = $('explainBtn');
  busy(btn, true, 'Reading your explanation…');
  try {
    bench.feedback = await api('/api/feedback', {
      concept: concept.id,
      runs: bench.runs.slice(-6).map((r) => ({ inputs: r.inputs, prediction: r.prediction })),
      explanation: $('explanation').value,
    });
    if (bench.feedback.verdict) {
      track(concept.id, (p) => ({ ...p, verdict: (VERDICT_RANK[bench.feedback.verdict] > (VERDICT_RANK[p.verdict] ?? 0)) ? bench.feedback.verdict : p.verdict }));
    }
    renderFeedback();
    reveal($('feedback'));
  } catch (err) {
    renderError('feedback', err.message);
  } finally {
    busy(btn, false);
  }
}

function renderError(id, message) {
  $(id).replaceChildren(h('p', { class: 'message warn', role: 'alert', text: message }));
}

// ---------- notebook: lab partner ----------

const HINT_LABELS = ['Give me a hint', 'A bigger hint', 'Walk me through it', 'Walk me through it again'];

function renderChat() {
  $('hintBtn').textContent = HINT_LABELS[bench.hintLevel];
  $('chat').replaceChildren(...bench.chat.map((m) => h('li', { class: m.who === 'you' ? 'you' : '' },
    h('span', { class: 'who', text: m.who === 'you' ? 'You' : m.label }),
    m.text,
    m.who === 'partner' ? suggestion(m.next) : null)));
}

async function askPartner(body, btn, label, youSaid) {
  if (youSaid) bench.chat.push({ who: 'you', text: youSaid });
  renderChat();
  busy(btn, true, 'Thinking…');
  try {
    const res = await api('/api/partner', {
      concept: concept.id,
      runs: bench.runs.slice(-6).map((r) => ({ inputs: r.inputs, prediction: r.prediction })),
      goal: bench.activity.goal,
      ...body,
    });
    bench.chat.push({ who: 'partner', label: res.source === 'offline' ? `${label} (built-in)` : label, text: res.reply, next: res.next });
  } catch (err) {
    bench.chat.push({ who: 'partner', label: 'Lab partner', text: err.message });
  } finally {
    busy(btn, false);
    renderChat();
  }
}

// ---------- teacher tools: one button, no separate mode ----------

function showKey() { return !$('teacherTools').hidden && $('answerKey').checked; }

function toggleTeacherTools() {
  const open = $('teacherTools').hidden;
  $('teacherTools').hidden = !open;
  $('teacherToggle').setAttribute('aria-expanded', String(open));
  renderQuiz();
  if (open) reveal($('teacherTools'));
}

// ---------- notebook: knowledge check ----------

function renderQuiz() {
  const quiz = bench.activity.quiz;
  const result = bench.quizResult;
  $('quizForm').replaceChildren(
    ...quiz.map((q, i) => h('fieldset', {},
      h('legend', { text: `${i + 1}. ${q.q}` }),
      ...q.options.map((o, j) => h('label', {},
        h('input', { type: 'radio', name: `q${i}`, value: j, required: true, checked: result?.picked[i] === j }),
        h('span', { text: o }))),
      result ? h('p', { class: `qresult ${result.picked[i] === q.answer ? 'right' : 'wrong'}`, text: `${result.picked[i] === q.answer ? 'Correct.' : `Not quite. The answer is “${q.options[q.answer]}”.`} ${q.why}` }) : null,
      !result && showKey() ? h('p', { class: 'qresult key', text: `Answer key: “${q.options[q.answer]}”. ${q.why}` }) : null)),
    quiz.length ? h('button', { type: 'submit', class: 'btn btn-ink' }, result ? 'Check again' : 'Check my answers') : h('p', { class: 'help', text: 'No questions for this activity.' }),
  );
  say('quizScore', result ? `You got ${result.score} of ${quiz.length}.` : '');
}

function checkQuiz(e) {
  e.preventDefault();
  const quiz = bench.activity.quiz;
  const data = new FormData($('quizForm'));
  const picked = quiz.map((_, i) => (data.has(`q${i}`) ? Number(data.get(`q${i}`)) : null));
  if (picked.includes(null)) return say('quizScore', 'Answer every question first.', true);
  const score = picked.filter((p, i) => p === quiz[i].answer).length;
  bench.quizResult = { picked, score };
  track(concept.id, (p) => ({ ...p, quiz: Math.max(p.quiz ?? 0, score) }));
  renderQuiz();
}

// ---------- teacher mode and share links ----------

const toB64u = (s) => btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
let draft = null;

/** Shared links are untrusted: they go through the same validator as model output. */
function activityFromHash() {
  const m = location.hash.match(/^#a=([\w-]+)$/);
  if (!m) return null;
  try {
    const { c, a } = JSON.parse(fromB64u(m[1]));
    const target = conceptById(c);
    const activity = target && cleanActivity(target, a);
    return activity ? { c, activity } : null;
  } catch {
    return null;
  }
}

function openTeacher() {
  $('tConcept').replaceChildren(...CONCEPTS.map((c) => h('option', { value: c.id, selected: c.id === concept.id }, c.title)));
  $('teacher').showModal();
}

async function createActivity(e) {
  e.preventDefault();
  const btn = $('tCreate');
  busy(btn, true, 'Writing and checking the activity…');
  say('tStatus', '');
  try {
    const c = $('tConcept').value;
    const res = await api('/api/activity', { concept: c, goal: $('tGoal').value, level: $('tLevel').value });
    draft = { c, a: res.activity };
    $('tTitle').textContent = res.activity.title;
    $('tGoalOut').textContent = res.activity.goal;
    $('tSteps').replaceChildren(...res.activity.steps.map((s) => h('li', { text: s.text })));
    $('tQuiz').replaceChildren(...res.activity.quiz.map((q) => h('li', {}, q.q, h('ul', {}, q.options.map((o, j) => h('li', { class: j === q.answer ? 'answer' : '', text: j === q.answer ? `${o} (answer)` : o }))))));
    $('tPreview').hidden = false;
    say('tStatus', res.source === 'offline'
      ? 'The AI is unavailable right now, so this is the built-in activity for this experiment.'
      : 'Activity ready. Every setting was checked against the simulator, and every question was solved a second time to confirm its answer.');
  } catch (err) {
    say('tStatus', err.message, true);
  } finally {
    busy(btn, false);
  }
}

async function copyLink() {
  const url = `${location.origin}/#a=${toB64u(JSON.stringify(draft))}`;
  try {
    await navigator.clipboard.writeText(url);
    say('tStatus', 'Link copied. Share it with your class.');
  } catch {
    say('tStatus', `Copy this link: ${url}`);
  }
}

function openDraft() {
  $('teacher').close();
  location.hash = `a=${toB64u(JSON.stringify(draft))}`;
}

function loadFromHash() {
  const shared = activityFromHash();
  if (shared) selectConcept(shared.c, { activity: shared.activity, fromTeacher: true });
  return Boolean(shared);
}

// ---------- wiring ----------

$('controls').addEventListener('submit', runExperiment);
$('prediction').addEventListener('input', () => { if (!anim) drawRest(); });
$('challenge').addEventListener('change', () => { say('runMessage', live() ? 'Live mode: results change as you move the sliders.' : 'Challenge mode: predict before every run.'); onInputsChanged(); });
$('clearRuns').addEventListener('click', () => {
  stopAnimation();
  Object.assign(bench, { runs: [], feedback: null });
  renderRuns(); renderFeedback(); onInputsChanged();
  say('runMessage', 'Runs cleared.');
});
$('explainForm').addEventListener('submit', explain);
$('hintBtn').addEventListener('click', () => {
  bench.hintLevel = Math.min(3, bench.hintLevel + 1);
  askPartner({ hintLevel: Math.min(3, bench.hintLevel) }, $('hintBtn'), `Hint ${Math.min(3, bench.hintLevel)} of 3`);
});
$('askForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('question').value.trim();
  if (!q) return;
  $('question').value = '';
  askPartner({ question: q }, $('askBtn'), 'Lab partner', q);
});
$('quizForm').addEventListener('submit', checkQuiz);
$('teacherOpen').addEventListener('click', openTeacher);
$('replayBtn').addEventListener('click', () => { const last = bench.runs.at(-1); if (last) replay(last); });
$('answerKey').addEventListener('change', renderQuiz);
$('shareCurrent').addEventListener('click', async () => {
  const url = `${location.origin}/#a=${toB64u(JSON.stringify({ c: concept.id, a: bench.activity }))}`;
  try {
    await navigator.clipboard.writeText(url);
    say('ttStatus', 'Link copied. Students who open it get this activity.');
  } catch {
    say('ttStatus', `Copy this link: ${url}`);
  }
});
$('teacherToggle').addEventListener('click', toggleTeacherTools);

/** Show one notebook panel. `nudge` makes the tab glow briefly so the student notices the next step. */
function showTab(id, { nudge = false } = {}) {
  for (const tab of document.querySelectorAll('.nb-tabs [role="tab"]')) {
    const on = tab.getAttribute('aria-controls') === id;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    tab.classList.toggle('nudge', on && nudge);
    $(tab.getAttribute('aria-controls')).hidden = !on;
  }
}

// ---------- downloads: runs as CSV (opens in Excel), and a branded lab report to print or save as PDF ----------

const BRAND = { name: 'Hunch', tagline: 'Test your hunch. See what really happens.', mark: '/icons/hunch-mark.svg' };
const today = () => new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
const csvCell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

function downloadCsv() {
  if (!bench.runs.length) return say('runsMsg', 'Run the experiment first, then download your runs.', true);
  const pred = predicted();
  const header = ['Run', ...concept.params.map((p) => (p.unit ? `${p.label} (${p.unit})` : p.label)),
    ...concept.outputs.map((o) => `${o.label} (${o.unit})`), `Your guess (${pred.unit})`, 'How close'];
  const rows = bench.runs.map((r, i) => [i + 1,
    ...concept.params.map((p) => (p.options ? fmtParam(p, r.inputs[p.key]) : r.inputs[p.key])),
    ...concept.outputs.map((o) => formatNumber(r.outputs[o.key])),
    r.prediction ?? '', predictionGap(concept, r)?.text ?? 'no guess']);
  // Branded title rows first; the BOM makes Excel read °, Ω and ² correctly.
  const lines = [[`${BRAND.name}: ${concept.title}`], [`Runs exported ${today()}`], [location.origin], [], header, ...rows];
  const csv = `﻿${lines.map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: `hunch-${concept.id}-runs.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  say('runsMsg', 'Downloaded. It opens in Excel or Google Sheets.');
}

/** A picture of the experiment as it is now, for the report. */
function snapshot() {
  try {
    drawRest(); // render, then read the pixels in the same tick
    return (view === '3d' ? canvas3d : canvas).toDataURL('image/png');
  } catch {
    return null;
  }
}

function printReport() {
  if (!bench.runs.length) return say('runsMsg', 'Run the experiment first, then save your lab report.', true);
  const pred = predicted();
  const f = bench.feedback;
  const gaps = bench.runs.map((r) => predictionGap(concept, r)).filter(Boolean);
  const shot = snapshot();
  const section = (title, ...kids) => h('section', {}, h('h2', { text: title }), ...kids);
  $('report').replaceChildren(...[
    h('header', { class: 'r-head' },
      h('img', { src: BRAND.mark, alt: '', width: 56, height: 41 }),
      h('div', {}, h('p', { class: 'r-brand', text: BRAND.name }), h('p', { class: 'r-tag', text: BRAND.tagline })),
      h('p', { class: 'r-date', text: today() })),
    h('h1', { text: `Lab report: ${concept.title}` }),
    h('p', { class: 'r-meta', text: `${concept.subject}, ${concept.topic}. ${concept.assumptions}` }),
    section('Goal', h('p', { text: bench.activity.goal })),
    shot ? h('img', { class: 'r-shot', src: shot, alt: `The experiment: ${captionFor(bench.runs.at(-1))}` }) : null,
    section('Runs', h('table', {},
      h('thead', {}, h('tr', {}, ['Run', 'Settings', 'My guess', 'Result', 'How close'].map((t) => h('th', { text: t })))),
      h('tbody', {}, bench.runs.map((r, i) => h('tr', {},
        h('td', { text: String(i + 1) }),
        h('td', { text: concept.params.map((p) => fmtParam(p, r.inputs[p.key])).join(', ') }),
        h('td', { text: r.prediction == null ? '' : fmtOut(pred, r.prediction) }),
        h('td', { text: fmtOut(pred, r.outputs[concept.predict.key]) }),
        h('td', { text: predictionGap(concept, r)?.text ?? 'no guess' })))))),
    gaps.length > 1 ? h('p', { text: `My guesses: ${gaps.map((g) => (g.spotOn ? 'spot on' : `${g.pct} off`)).join(' → ')}` }) : null,
    section('My explanation', h('p', { class: 'r-hand', text: $('explanation').value.trim() || 'Not written yet.' })),
    f ? section('Lab partner feedback',
      ...[f.verdict ? h('p', { class: 'r-verdict', text: VERDICT_TEXT[f.verdict] }) : null,
        f.gotRight ? h('p', {}, h('b', { text: 'What I got right: ' }), f.gotRight) : null,
        f.lookAgain ? h('p', {}, h('b', { text: f.verdict === 'solid' ? 'Go further: ' : 'Look again: ' }), f.lookAgain) : null,
        f.hint ? h('p', {}, h('b', { text: 'Think about: ' }), f.hint) : null].filter(Boolean)) : null,
    bench.quizResult ? section('Check your understanding', h('p', { text: `${bench.quizResult.score} of ${bench.activity.quiz.length} correct` })) : null,
    h('footer', { class: 'r-foot', text: `Made with ${BRAND.name}, ${location.origin}. Every number comes from the simulator; the AI only judges the reasoning.` }),
  ].filter(Boolean));
  const title = document.title;
  document.title = `Hunch lab report - ${concept.title}`; // the browser suggests this as the PDF file name
  window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
  window.print();
}
$('csvBtn').addEventListener('click', downloadCsv);
$('reportBtn').addEventListener('click', printReport);

// ---------- show how dragging the 3D view works ----------
let dragDemoTimer = 0;
function playDragDemo() {
  if (view !== '3d' || !stage3d || reduceMotion.matches) return;
  $('dragDemo').hidden = false;
  stage3d.demo(2.8);
  clearTimeout(dragDemoTimer);
  dragDemoTimer = setTimeout(() => { $('dragDemo').hidden = true; }, 2800);
}
$('dragHint').addEventListener('click', playDragDemo);

// ---------- a short guided tour: first visit, or the Tour button ----------
const TOUR_KEY = 'hunch.tour.v1';
const TOUR = [
  { target: '.bench-head', title: 'Welcome to Hunch', text: 'A physics lab where you guess first, run the experiment, then explain what happened. This tour takes 30 seconds.' },
  { target: '.stage-frame', title: 'Your experiment, in 3D', text: 'Drag to turn it all the way round, scroll to zoom, and double-click to reset. "Diagram" switches to a flat drawing.', show: playDragDemo },
  { target: '#params', title: 'Set it up', text: 'Drag the protractor to aim, slide the rocket for speed, and pick a planet.' },
  { target: '.predict', title: 'Guess first', text: 'Your guess becomes a see-through ghost in the experiment, and the gap to the real result is measured for you.' },
  { target: '#runBtn', title: 'Run it', text: 'Watch the real result land next to your guess. Replay any run.' },
  { target: '#explainSec', before: () => showTab('explainSec'), title: 'Explain it', text: 'Say why in your own words. The AI lab partner checks your reasoning against the real numbers and asks you a question. It never just hands you the answer.' },
  { target: '#menuBtn', title: 'More experiments', text: 'A pendulum and an electric circuit are here too, with your progress and what is coming next.' },
  { target: '#teacherToggle', title: 'For teachers', text: 'Turn a learning goal into a checked activity and share it with one link. No accounts needed.' },
];
let tourStep = -1;
const tourSpot = h('div', { class: 'tour-spot', hidden: true });
const tourCard = h('div', { class: 'tour-card', role: 'dialog', 'aria-labelledby': 'tourTitle', 'aria-describedby': 'tourText', tabindex: '-1', hidden: true },
  h('p', { class: 'tour-count', id: 'tourCount' }),
  h('h2', { id: 'tourTitle' }),
  h('p', { id: 'tourText' }),
  h('div', { class: 'tour-actions' },
    h('button', { type: 'button', class: 'btn btn-link', onclick: () => endTour() }, 'Skip tour'),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', class: 'btn btn-quiet btn-sm', id: 'tourBack', onclick: () => showStep(tourStep - 1) }, 'Back'),
    h('button', { type: 'button', class: 'btn btn-ink btn-sm', id: 'tourNext', onclick: () => showStep(tourStep + 1) }, 'Next')));
document.body.append(tourSpot, tourCard);

function showStep(i) {
  if (i >= TOUR.length) return endTour();
  if (i < 0) return;
  closeMenu();
  tourStep = i;
  const step = TOUR[i];
  $('tourCount').textContent = `${i + 1} of ${TOUR.length}`;
  $('tourTitle').textContent = step.title;
  $('tourText').textContent = step.text;
  $('tourBack').disabled = i === 0;
  $('tourNext').textContent = i === TOUR.length - 1 ? 'Finish' : 'Next';
  tourSpot.hidden = false;
  tourCard.hidden = false;
  step.before?.();
  document.querySelector(step.target).scrollIntoView({ block: 'center', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  placeTour();
  setTimeout(placeTour, 400); // again once a smooth scroll has settled
  tourCard.focus({ preventScroll: true });
  step.show?.();
}

/** Spotlight the target and put the card beside it, inside the window. */
function placeTour() {
  if (tourStep < 0) return;
  const r = document.querySelector(TOUR[tourStep].target).getBoundingClientRect();
  const pad = 6;
  Object.assign(tourSpot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
  const w = tourCard.offsetWidth;
  const ch = tourCard.offsetHeight;
  let top = r.bottom + 16;
  if (top + ch > innerHeight - 8) top = r.top - ch - 16;
  if (top < 8) top = innerHeight - ch - 16; // target fills the screen: sit at the bottom
  const left = Math.min(Math.max(8, r.left), innerWidth - w - 8);
  Object.assign(tourCard.style, { left: `${left}px`, top: `${top}px` });
}

function endTour() {
  tourStep = -1;
  tourSpot.hidden = true;
  tourCard.hidden = true;
  try { localStorage.setItem(TOUR_KEY, 'done'); } catch { /* storage blocked */ }
}

let tourFrame = 0;
const replaceTour = () => { cancelAnimationFrame(tourFrame); tourFrame = requestAnimationFrame(placeTour); };
window.addEventListener('resize', replaceTour);
window.addEventListener('scroll', replaceTour, { passive: true, capture: true }); // capture: the notebook scrolls too
tourCard.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') endTour();
  else if (e.key === 'ArrowRight') showStep(tourStep + 1);
  else if (e.key === 'ArrowLeft') showStep(tourStep - 1);
});
$('tourBtn').addEventListener('click', () => showStep(0));

// ---------- experiments menu (a modal drawer: focus is trapped, Esc closes it) ----------
const drawer = $('drawer');
function closeMenu() { if (drawer.open) drawer.close(); }
$('menuBtn').addEventListener('click', () => { drawer.showModal(); $('menuBtn').setAttribute('aria-expanded', 'true'); });
drawer.addEventListener('close', () => $('menuBtn').setAttribute('aria-expanded', 'false'));
drawer.addEventListener('click', (e) => {
  // a click on the backdrop lands on the dialog itself, outside its box
  const r = drawer.getBoundingClientRect();
  if (e.target === drawer && (e.clientX > r.right || e.clientX < r.left || e.clientY < r.top || e.clientY > r.bottom)) closeMenu();
});

// ---------- notebook tabs: one wide panel at a time (ARIA tabs, arrow keys move between them) ----------
const tabs = [...document.querySelectorAll('.nb-tabs [role="tab"]')];
for (const tab of tabs) {
  tab.addEventListener('click', () => showTab(tab.getAttribute('aria-controls')));
  tab.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length];
    showTab(next.getAttribute('aria-controls'));
    next.focus();
  });
}
$('teacherForm').addEventListener('submit', createActivity);
$('tCopy').addEventListener('click', copyLink);
$('tOpen').addEventListener('click', openDraft);
$('resetProgress').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  if (btn.dataset.armed !== 'true') {
    btn.dataset.armed = 'true';
    btn.textContent = 'Click again to erase your progress';
    setTimeout(() => { btn.dataset.armed = 'false'; btn.textContent = 'Reset my progress'; }, 4000);
    return;
  }
  progress = {};
  try { localStorage.removeItem(PROGRESS_KEY); } catch { /* nothing stored */ }
  btn.dataset.armed = 'false';
  btn.textContent = 'Progress erased';
  renderLibrary();
});
window.addEventListener('hashchange', loadFromHash);
const sizes = new ResizeObserver(resize);
sizes.observe(canvas);
sizes.observe(canvas3d);
$('view3d').addEventListener('click', () => setView('3d'));
$('view2d').addEventListener('click', () => setView('2d'));
init3D();
document.fonts?.ready.then(() => { if (!anim) drawRest(); });

if (!loadFromHash()) selectConcept(CONCEPTS[0].id);
let toured = false;
try { toured = localStorage.getItem(TOUR_KEY) === 'done'; } catch { /* storage blocked: show the tour */ }
if (!toured) setTimeout(() => showStep(0), 900);
