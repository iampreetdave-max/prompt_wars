import { GoogleGenAI } from '@google/genai';

/**
 * Gemini client. On Cloud Run it uses Vertex AI with the service account
 * (no API key in the code or the environment). Locally, GEMINI_API_KEY works too.
 * Without either, `enabled` is false and the app serves its built-in hints.
 */
export function createGemini(env = process.env) {
  const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
  const enabled = Boolean(env.GEMINI_API_KEY || env.GOOGLE_CLOUD_PROJECT);
  let client;

  return {
    enabled,
    model,
    async json({ system, prompt, schema, temperature }) {
      client ??= env.GEMINI_API_KEY
        ? new GoogleGenAI({ apiKey: env.GEMINI_API_KEY, httpOptions: { timeout: 30_000 } })
        : new GoogleGenAI({
          vertexai: true,
          project: env.GOOGLE_CLOUD_PROJECT,
          location: env.GOOGLE_CLOUD_LOCATION || 'global',
          httpOptions: { timeout: 30_000 },
        });
      const started = Date.now();
      const res = await client.models.generateContent({
        model,
        contents: prompt,
        config: { systemInstruction: system, temperature, responseMimeType: 'application/json', responseJsonSchema: schema },
      });
      const usage = res.usageMetadata ?? {};
      console.log(JSON.stringify({
        severity: 'INFO', message: 'gemini call', model, ms: Date.now() - started,
        inputTokens: usage.promptTokenCount, outputTokens: usage.candidatesTokenCount,
      }));
      return JSON.parse(res.text);
    },
  };
}
