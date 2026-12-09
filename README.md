# LabLoop: learn physics by experimenting

**Challenge:** Practical Learning Simulator (PromptWars x 7Blocks): help students move from memorizing concepts to understanding them by experimenting and seeing results.

**Live app:** https://labloop.iampreetdave.workers.dev

LabLoop is a virtual physics lab built around one habit: **predict, run, explain**. A student guesses the result before running an experiment, watches their pencil guess get overwritten in ink by the real result, then explains why in their own words. An AI lab partner (Google's Gemma 4 on Cloudflare Workers AI) reads that explanation next to the actual run data and answers like a good lab partner would. It says what was right, points at the number to look at again, asks one question, and suggests the next fair test. It never just hands over the answer.

## Why it is different

Most AI study tools explain the answer. LabLoop makes you commit to a guess first, then shows you exactly how wrong you were, then helps you work out why.

1. **Your guess becomes a ghost in the experiment.** It appears as a see-through ball at the distance you predicted, a ghost pendulum swinging at the period you predicted, or a ghost needle on the ammeter. The gap to the real result is measured and labelled, for example "14.7 m too far (42%)". This is the predict, observe, explain loop from physics teaching, with the surprise made visible.
2. **The AI judges your reasoning, and it cannot make up the physics.** The simulator computes every number, the model only reasons over those numbers, and every reply is checked before you see it. The prompts pass 9 of 9 cases on a labelled evaluation, including a prompt-injection attempt.
3. **You can watch yourself learn.** The run log tracks how far off each guess was, for example "42% off → 17% off → spot on".
4. **Teachers get it in one click.** The "For teachers" button turns a learning goal into a checked activity, shares it as one link (no accounts), and can show the answer key. Self-learners switch off challenge mode to see results change live as they move the sliders.

| Predict, then run | Explain, get feedback | Teacher mode |
| --- | --- | --- |
| ![The 60° run in ink over the faded 30° run, with the student's pencil guess at 60 m](docs/experiment.jpg) | ![AI feedback: Not there yet, what you got right, look again, think about](docs/feedback.jpg) | ![A generated activity on planet gravity with self-checked questions](docs/teacher-mode.jpg) |

## What a student can do

| Challenge requirement | In LabLoop |
| --- | --- |
| Concept library by subject, topic and difficulty | Physics → Motion (projectile, pendulum) and Electricity (circuit), each tagged Beginner or Intermediate with progress status |
| Interactive controls | Sliders and choices for angle, speed, height, planet gravity, string length, mass, release angle, voltage, resistances, series or parallel wiring |
| Live result | Animated canvas, live readouts and a plain-language caption. Challenge mode hides results until you predict; switching it off updates results as the sliders move |
| Guided experiment | Every concept has a goal, steps with one-click "Set this up" presets, and a prediction prompt |
| Explanation and feedback | AI feedback on the student's own explanation, a three-step hint ladder, and a lab partner you can ask questions |
| Knowledge checks | Three questions per activity with an explanation for every answer |
| Works on a laptop or phone | Responsive layout, no install, no account |
| Optional: challenge mode | Predict-before-run is on by default; the guess is drawn on the graph in pencil |
| Optional: teacher activities | Teacher mode turns a learning goal into a validated activity and a shareable link |
| Optional: progress tracking | Runs, prediction accuracy, best explanation and quiz score per concept, stored in the browser |
| Optional: accessibility | Keyboard-operable controls, live text captions of every animation, screen-reader labels, reduced-motion support, high-contrast palette, Lexend type |

## How the AI is used (and kept honest)

1. **The simulator owns the numbers.** Physics runs in `public/physics.js` (closed-form projectile motion, exact pendulum period via the arithmetic-geometric mean with an RK4 animation, Ohm's law for series and parallel). The server recomputes every result from the inputs, so the model only ever reasons over correct figures and never invents them.
2. **Structured prompts with a rubric.** Each task has a role, ordered steps, an explicit verdict rubric, a worked example, and a JSON schema whose enums come from the simulator (valid inputs, known misconceptions).
3. **Untrusted text stays data.** Student and teacher text goes inside tags with the tag characters neutralised. The system instruction says to treat it as data, so a prompt-injection attempt is graded as an explanation, not obeyed.
4. **Every reply is validated.** Suggested experiments must be on the real control grid, misconception ids must exist, and text is length-capped. Anything invalid is dropped.
5. **Generated quizzes are double-checked.** Teacher-mode questions are solved again in a separate model call, and only questions where both answers agree are kept. The gaps are filled from the hand-checked built-in questions.
6. **It never breaks.** A slow model call gets a second copy after 8 seconds and the first answer wins. If the model is still unavailable, LabLoop serves built-in hints and activities and labels them as built-in.

The full prompt design is in [PROMPTS.md](PROMPTS.md). `npm run eval` sends nine labelled student explanations, including a prompt-injection attempt, through the running app. All nine pass.

## Built on Cloudflare

- **Workers Static Assets** serve the app from Cloudflare's edge, with security headers from `public/_headers`.
- **A Worker** (`src/worker.js`) answers the three API routes. It validates input, recomputes results, builds the prompt and validates the reply.
- **Workers AI** runs **Google's Gemma 4** (`@cf/google/gemma-4-26b-a4b-it`) with JSON-schema output. The `AI` binding authenticates the Worker, so there is no API key anywhere.
- **The rate limiting binding** allows 30 API calls a minute per client.
- **Workers Logs** receive structured JSON logs with model latency and token counts.

## Architecture

```
browser (public/)                       Cloudflare Worker (src/)                  Workers AI
 physics.js  simulate + validate  ──►  validate inputs, recompute results  ──►  Gemma 4
 app.js      canvas, notebook          build grounded prompt (prompts.js)        (JSON schema)
                                 ◄──   validate reply, or fall back        ◄──
```

There is no database. Progress lives in the browser's localStorage, and shared activities travel inside the link itself and are validated again when opened.

## Run it

```bash
npm install
npm run dev        # http://localhost:8787 (Workers AI runs remotely, so log in with `npx wrangler login`)
npm test           # 24 tests, no network needed
npm run eval       # 9 labelled student explanations through the running app
npm run deploy     # deploy to Cloudflare
```

To swap models, change `AI_MODEL` in `wrangler.jsonc`.
## Security and privacy

- Strict Content Security Policy (no inline scripts or styles), `nosniff`, no referrer, HSTS, and `frame-ancestors 'none'`.
- All input is validated on the server against the simulator's ranges. JSON bodies are limited to 16 KB, and the API is rate limited per client.
- The UI never uses `innerHTML`. Model output and shared links are rendered as text only.
- No accounts and no server-side storage. The footer tells students their notebook text is sent to an AI model for feedback.

## Tests

`npm test` uses Node's built-in test runner. It checks the physics against textbook results, including a check that the RK4 animation matches the exact period formula. It also checks validation of untrusted activities and model replies, the API security headers, rate limiting, fallbacks when the model fails, and that student text cannot escape its prompt tags. The Worker tests use a fake AI binding, so they need no network.

## Licence

MIT
