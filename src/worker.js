// Cloudflare Worker: the static app in public/ is served by Workers Static Assets;
// this Worker only answers /api/* and /healthz.
import { conceptById, cleanInputs, cleanSet, cleanActivity, cleanText } from '../public/physics.js';
import { feedbackPrompt, partnerPrompt, activityPrompt, verifyPrompt } from './prompts.js';
import { createAI } from './ai.js';

const LEVELS = ['Middle school', 'High school', 'College'];
const MAX_RUNS = 8;
const MAX_BODY = 16_384;

class BadRequest extends Error {}

const log = (severity, message, extra = {}) => console.log(JSON.stringify({ severity, message, ...extra }));

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...headers,
  },
});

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
    source: 'ai',
    verdict,
    gotRight: cleanText(raw.got_right, 300),
    lookAgain: cleanText(raw.look_again, 400),
    hint: cleanText(raw.hint, 200),
    misconceptions: [...new Set((Array.isArray(raw.misconceptions) ? raw.misconceptions : []).filter((id) => known.has(id)))],
    next: cleanNext(concept, raw.next_experiment),
  };
}

/** Run a model task; on any failure fall back to built-in content so the lab never breaks. */
async function withFallback(ai, task, fallback) {
  if (!ai.enabled) return fallback();
  try {
    return await task();
  } catch (err) {
    log('WARNING', 'model call failed, serving built-in content', { error: String(err?.message ?? err).slice(0, 300) });
    return fallback();
  }
}

// ---------- routes ----------

async function feedback(body, ai) {
  const concept = parseConcept(body);
  const runs = parseRuns(concept, body.runs, { min: 1 });
  const explanation = requireText(body.explanation, { min: 3, max: 600, name: 'your explanation' });
  return withFallback(ai,
    async () => cleanFeedback(concept, await ai.json(feedbackPrompt(concept, runs, explanation))),
    () => ({ source: 'offline', verdict: null, gotRight: '', lookAgain: concept.hints[0], hint: concept.hints[1], misconceptions: [], next: null }));
}

async function partner(body, ai) {
  const concept = parseConcept(body);
  const runs = parseRuns(concept, body.runs ?? [], { min: 0 });
  const hintLevel = [1, 2, 3].includes(body.hintLevel) ? body.hintLevel : null;
  const question = body.question == null ? '' : requireText(body.question, { min: 2, max: 400, name: 'your question' });
  if (!hintLevel && !question) throw new BadRequest('Ask a question or ask for a hint.');
  const goal = cleanText(body.goal, 240);
  return withFallback(ai,
    async () => {
      const raw = await ai.json(partnerPrompt(concept, runs, { question, hintLevel, goal }));
      const reply = cleanText(raw?.reply, 700);
      if (!reply) throw new Error('model returned an empty reply');
      return { source: 'ai', reply, next: cleanNext(concept, raw.next_experiment) };
    },
    () => ({ source: 'offline', reply: concept.hints[(hintLevel ?? 1) - 1], next: null }));
}

async function activity(body, ai) {
  const concept = parseConcept(body);
  const goal = requireText(body.goal, { min: 5, max: 300, name: 'the learning goal' });
  const level = LEVELS.includes(body.level) ? body.level : 'High school';
  return withFallback(ai,
    async () => {
      const raw = await ai.json(activityPrompt(concept, goal, level));
      const result = cleanActivity(concept, {
        ...raw,
        steps: (Array.isArray(raw?.steps) ? raw.steps : []).map((s) => ({
          text: s?.text,
          set: Array.isArray(s?.set) ? Object.fromEntries(s.set.map((x) => [x?.input, x?.value])) : undefined,
        })),
      });
      if (!result) throw new Error('model activity failed validation');
      result.quiz = await verifiedQuiz(ai, concept, result.quiz);
      return { source: 'ai', activity: result };
    },
    () => ({ source: 'offline', activity: concept.activity }));
}

/** Keep only quiz items an independent solve agrees with; top up from the built-in, checked questions. */
async function verifiedQuiz(ai, concept, quiz) {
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

const ROUTES = { '/api/feedback': feedback, '/api/partner': partner, '/api/activity': activity };

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/healthz') return json({ ok: true, ai: Boolean(env.AI) });
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const route = ROUTES[pathname];
    if (!route) return json({ error: 'Not found.' }, 404);
    if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405, { allow: 'POST' });

    // Cloudflare's rate limiting binding: 30 requests a minute per client IP (see wrangler.jsonc).
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
      if (!success) return json({ error: 'Too many requests. Wait a minute and try again.' }, 429, { 'retry-after': '60' });
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: 'That message is too long.' }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return json({ error: 'The request was not valid JSON.' }, 400); }

    try {
      return json(await route(body ?? {}, createAI(env)));
    } catch (err) {
      if (err instanceof BadRequest) return json({ error: err.message }, 400);
      log('ERROR', 'unhandled error', { error: String(err?.stack ?? err).slice(0, 1000), path: pathname });
      return json({ error: 'Something went wrong on our side. Try again.' }, 500);
    }
  },
};
