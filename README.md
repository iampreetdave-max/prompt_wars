# LabLoop: learn physics by experimenting

**Challenge:** Practical Learning Simulator (PromptWars x 7Blocks): help students move from memorizing concepts to understanding them by experimenting and seeing results.

**Live app:** _deploying to Google Cloud Run (link added after deploy)_

LabLoop is a virtual physics lab built around one habit: **predict, run, explain**. A student guesses the result before running an experiment, watches their pencil guess get overwritten in ink by the real result, then explains why in their own words. Gemini reads that explanation next to the actual run data and answers like a good lab partner would. It says what was right, points at the number to look at again, asks one question, and suggests the next fair test. It never just hands over the answer.

## What a student can do

| Challenge requirement | In LabLoop |
| --- | --- |
| Concept library by subject, topic and difficulty | Physics → Motion (projectile, pendulum) and Electricity (circuit), each tagged Beginner or Intermediate with progress status |
| Interactive controls | Sliders and choices for angle, speed, height, planet gravity, string length, mass, release angle, voltage, resistances, series or parallel wiring |
| Live result | Animated canvas, live readouts and a plain-language caption. Challenge mode hides results until you predict; switching it off updates results as the sliders move |
| Guided experiment | Every concept has a goal, steps with one-click "Set this up" presets, and a prediction prompt |
| Explanation and feedback | Gemini feedback on the student's own explanation, a three-step hint ladder, and a lab partner you can ask questions |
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
6. **It never breaks.** If Gemini is slow or unavailable, LabLoop serves built-in hints and activities and labels them as built-in.

The full prompt design is in [PROMPTS.md](PROMPTS.md). `npm run eval` runs labelled student explanations, including a prompt-injection case, against the live model.

## Google Cloud

- **Gemini on Vertex AI** (`@google/genai`) for feedback, hints, the lab partner and teacher activities. On Cloud Run it authenticates with the service account, so there is no API key in the code or environment.
- **Cloud Run** hosts the app. It is a single stateless container that scales to zero.
- **Cloud Build** builds the container from source on deploy.
- **Cloud Logging** receives structured JSON logs, including model latency and token counts per call.

## Architecture

```
browser (public/)                         Cloud Run (server.js)                  Vertex AI
 physics.js  simulate + validate  ──►  validate inputs, recompute results ──►  Gemini
 app.js      canvas, notebook          build grounded prompt (lib/prompts.js)    (JSON schema)
                                 ◄──   validate reply, or fall back       ◄──
```

There is no database. Progress lives in the browser's localStorage, and shared activities travel inside the link itself and are validated again when opened.

## Run it

```bash
npm install
npm start                       # http://localhost:8080 (built-in hints only)
GOOGLE_CLOUD_PROJECT=my-project npm start   # with Gemini via Vertex AI (uses gcloud ADC)
GEMINI_API_KEY=... npm start                # or with a Gemini API key
npm test                        # 23 tests, no network needed
npm run eval                    # prompt evaluation against the live model
```

Optional settings: `GEMINI_MODEL` (default `gemini-2.5-flash`), `GOOGLE_CLOUD_LOCATION` (default `global`).

### Deploy

```bash
gcloud run deploy labloop --source . --region asia-south1 --allow-unauthenticated \
  --set-env-vars GOOGLE_CLOUD_PROJECT=$PROJECT,GOOGLE_CLOUD_LOCATION=global
```

The Cloud Run service account needs the `roles/aiplatform.user` role.

## Security and privacy

- Strict Content Security Policy (no inline scripts or styles), `nosniff`, no referrer, HSTS, and `frame-ancestors 'none'`.
- All input is validated on the server against the simulator's ranges. JSON bodies are limited to 16 KB, and the API is rate limited per client.
- The UI never uses `innerHTML`. Model output and shared links are rendered as text only.
- No accounts and no server-side storage. The footer tells students their notebook text is sent to Gemini for feedback.

## Tests

`npm test` uses Node's built-in test runner. It checks the physics against textbook results, including a check that the RK4 animation matches the exact period formula. It also checks validation of untrusted activities and model replies, the security headers, rate limiting, fallbacks when the model fails, and that student text cannot escape its prompt tags. The server tests use a fake model, so they need no network.

## Licence

MIT
