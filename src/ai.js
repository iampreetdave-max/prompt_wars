/**
 * Workers AI client. The `AI` binding authenticates the Worker to Cloudflare,
 * so there is no API key anywhere. Without the binding, `enabled` is false and
 * the app serves its built-in hints.
 */
export const DEFAULT_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const HEDGE_MS = 8_000; // a call still pending after this gets a twin; first good answer wins
const TIMEOUT_MS = 30_000;

export function createAI(env) {
  const model = env.AI_MODEL || DEFAULT_MODEL;

  async function once({ system, prompt, schema, temperature }) {
    const started = Date.now();
    const res = await env.AI.run(model, {
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      response_format: { type: 'json_schema', json_schema: { name: 'reply', schema } },
      temperature,
      max_tokens: 1500,
      chat_template_kwargs: { enable_thinking: false },
    });
    const content = res?.choices?.[0]?.message?.content ?? res?.response;
    console.log(JSON.stringify({
      severity: 'INFO', message: 'model call', model, ms: Date.now() - started,
      inputTokens: res?.usage?.prompt_tokens, outputTokens: res?.usage?.completion_tokens,
    }));
    if (content && typeof content === 'object') return content;
    if (typeof content !== 'string' || !content.trim()) throw new Error('model returned no content');
    // Some models wrap JSON in a code fence even in JSON mode; take the outermost object.
    return JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
  }

  return {
    enabled: Boolean(env.AI),
    model,
    /** Hedged request: queue delays are the usual cause of slow replies, so a second copy usually lands fast. */
    json(req) {
      return new Promise((resolve, reject) => {
        let failures = 0;
        let attempts = 0;
        const timers = [];
        const done = (fn, value) => { timers.forEach(clearTimeout); fn(value); };
        const attempt = () => {
          attempts += 1;
          once(req).then((v) => done(resolve, v), (err) => {
            failures += 1;
            if (failures === 1 && attempts === 1) { clearTimeout(timers[0]); attempt(); } // fast failure: retry now
            else if (failures === attempts && attempts >= 2) done(reject, err);
          });
        };
        timers.push(setTimeout(() => { if (attempts === 1) attempt(); }, HEDGE_MS));
        timers.push(setTimeout(() => done(reject, new Error('model timed out')), TIMEOUT_MS));
        attempt();
      });
    },
  };
}
