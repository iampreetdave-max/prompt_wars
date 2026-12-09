import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { conceptById, cleanInputs, cleanSet, cleanActivity, cleanText } from './public/physics.js';
import { feedbackPrompt, partnerPrompt, activityPrompt, verifyPrompt } from './lib/prompts.js';
import { createGemini } from './lib/ai.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const LEVELS = ['Middle school', 'High school', 'College'];
const MAX_RUNS = 8;

class BadRequest extends Error {}

const log = (severity, message, extra = {}) => console.log(JSON.stringify({ severity, message, ...extra }));

// ---------- request validation (the trust boundary) ----------

function parseConcept(body) {
  const concept = conceptById(body?.concept);
  if (!concept) throw new BadRequest('Unknown experiment.');
  return concept;
}

/** Runs arrive as inputs + prediction only. Results are recomputed here, never trusted from the client. */
function parseRuns(concept, raw, { min }) {
  if (!Array.isArray(raw) || raw.length < min) throw new BadRequest(min ? 'Run the experiment first.' : 'Runs must be a list.');
  return raw.slice(-MAX_RUNS).map((r) => {
    const inputs = cleanInputs(concept, r?.inputs);
    if (!inputs) throw new BadRequest('A run has settings outside the simulator range.');
    const p = r.prediction;
    if (p != null && !(typeof p === 'number' && Number.isFinite(p) && Math.abs(p) <= 1e6)) throw new BadRequest('A prediction is not a valid number.');
    return { inputs, outputs: concept.compute(inputs), prediction: p ?? null };
  });
}

function requireText(raw, { min, max, name }) {
  const t = cleanText(raw, max);
  if (t.length < min) throw new BadRequest(`Write a little more in ${name}.`);
  return t;
}

// ---------- model output validation ----------

function cleanNext(concept, n) {
  if (!n || typeof n !== 'object') return null;
  const set = cleanSet(concept, { [n.input]: n.value });
  return set ? { set, why: cleanText(n.why, 160) } : null;
}

function cleanFeedback(concept, raw) {
  const known = new Set(concept.misconceptions.map((m) => m.id));
  const verdict = ['solid', 'partial', 'not_yet'].includes(raw?.verdict) ? raw.verdict : null;
  if (!verdict) throw new Error('model returned no verdict');
  return {
    source: 'gemini',
    verdict,
    gotRight: cleanText(raw.got_right, 300),
    lookAgain: cleanText(raw.look_again, 400),
    hint: cleanText(raw.hint, 200),
    misconceptions: [...new Set((raw.misconceptions ?? []).filter((id) => known.has(id)))],
    next: cleanNext(concept, raw.next_experiment),
  };
}

// ---------- app ----------

export function createApp({ ai = createGemini() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Cloud Run sits behind one Google front end.

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
    next();
  });

  app.get('/healthz', (req, res) => res.json({ ok: true, ai: ai.enabled }));

  app.use('/api', rateLimit({ windowMs: 60_000, max: 30 }));
  app.use('/api', express.json({ limit: '16kb' }));

  /** Run a model task; on any failure fall back to built-in content so the lab never breaks. */
  const withFallback = async (task, fallback) => {
    if (!ai.enabled) return fallback();
    try {
      return await task();
    } catch (err) {
      log('WARNING', 'model call failed, serving built-in content', { error: String(err?.message ?? err).slice(0, 300) });
      return fallback();
    }
  };

  app.post('/api/feedback', async (req, res) => {
    const concept = parseConcept(req.body);
    const runs = parseRuns(concept, req.body.runs, { min: 1 });
    const explanation = requireText(req.body.explanation, { min: 3, max: 600, name: 'your explanation' });
    res.json(await withFallback(
      async () => cleanFeedback(concept, await ai.json(feedbackPrompt(concept, runs, explanation))),
      () => ({ source: 'offline', verdict: null, gotRight: '', lookAgain: concept.hints[0], hint: concept.hints[1], misconceptions: [], next: null }),
    ));
  });

  app.post('/api/partner', async (req, res) => {
    const concept = parseConcept(req.body);
    const runs = parseRuns(concept, req.body.runs ?? [], { min: 0 });
    const hintLevel = [1, 2, 3].includes(req.body.hintLevel) ? req.body.hintLevel : null;
    const question = req.body.question == null ? '' : requireText(req.body.question, { min: 2, max: 400, name: 'your question' });
    if (!hintLevel && !question) throw new BadRequest('Ask a question or ask for a hint.');
    const goal = cleanText(req.body.goal, 240);
    res.json(await withFallback(
      async () => {
        const raw = await ai.json(partnerPrompt(concept, runs, { question, hintLevel, goal }));
        const reply = cleanText(raw?.reply, 700);
        if (!reply) throw new Error('model returned an empty reply');
        return { source: 'gemini', reply, next: cleanNext(concept, raw.next_experiment) };
      },
      () => ({ source: 'offline', reply: concept.hints[(hintLevel ?? 1) - 1], next: null }),
    ));
  });

  app.post('/api/activity', async (req, res) => {
    const concept = parseConcept(req.body);
    const goal = requireText(req.body.goal, { min: 5, max: 300, name: 'the learning goal' });
    const level = LEVELS.includes(req.body.level) ? req.body.level : 'High school';
    res.json(await withFallback(
      async () => {
        const raw = await ai.json(activityPrompt(concept, goal, level));
        const activity = cleanActivity(concept, {
          ...raw,
          steps: (raw?.steps ?? []).map((s) => ({
            text: s?.text,
            set: Array.isArray(s?.set) ? Object.fromEntries(s.set.map((x) => [x?.input, x?.value])) : undefined,
          })),
        });
        if (!activity) throw new Error('model activity failed validation');
        activity.quiz = await verifiedQuiz(concept, activity.quiz);
        return { source: 'gemini', activity };
      },
      () => ({ source: 'offline', activity: concept.activity }),
    ));
  });

  /** Keep only quiz items an independent solve agrees with; top up from the built-in, checked questions. */
  async function verifiedQuiz(concept, quiz) {
    let kept = [];
    if (quiz.length) {
      try {
        const { answers = [] } = await ai.json(verifyPrompt(concept, quiz));
        kept = quiz.filter((q, i) => answers.some((a) => a.question === i && a.answer === q.answer));
        if (kept.length < quiz.length) log('INFO', 'dropped quiz items the self-check disagreed with', { dropped: quiz.length - kept.length });
      } catch (err) {
        log('WARNING', 'quiz self-check failed, using built-in questions', { error: String(err?.message ?? err).slice(0, 300) });
      }
    }
    return [...kept, ...concept.activity.quiz].slice(0, 3);
  }

  // no-cache + ETag: browsers revalidate (cheap 304s), so a redeploy is never served stale.
  app.use(express.static(PUBLIC_DIR, { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  // Express 5 forwards rejected promises from async handlers here.
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err instanceof BadRequest) return res.status(400).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That message is too long.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request was not valid JSON.' });
    log('ERROR', 'unhandled error', { error: String(err?.stack ?? err).slice(0, 1000), path: req.path });
    res.status(500).json({ error: 'Something went wrong on our side. Try again.' });
  });

  return app;
}

/**
 * Fixed-window rate limit per client IP.
 * ponytail: in-memory, so each Cloud Run instance counts separately; move to Redis or Cloud Armor if abuse appears.
 */
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 10_000) hits.clear();
    const entry = hits.get(req.ip);
    if (!entry || now > entry.reset) hits.set(req.ip, { count: 1, reset: now + windowMs });
    else if (++entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
    }
    next();
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ai = createGemini();
  const port = Number(process.env.PORT) || 8080;
  const server = createApp({ ai }).listen(port, () => log('INFO', `LabLoop listening on ${port}`, { ai: ai.enabled, model: ai.model }));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}
