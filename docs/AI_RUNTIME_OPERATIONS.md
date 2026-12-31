# AI runtime operations

Citius Concierge and the Sacred Bharat Journey Planner share one server-only OpenRouter and rate-limit configuration. Next.js calls Convex with `AI_RUNTIME_SECRET`; the same value must be stored independently in the Next.js deployment environment and the Convex runtime. `AI_RATE_LIMIT_SALT` belongs only to the Next.js server and must never use a `NEXT_PUBLIC_` name.

## Local policy

Run `bun run ai:config-check` before deployment. It verifies that key names are assigned to the
correct server-only groups without reading or printing values. During Vercel Preview and Production
builds it also verifies, by name only, that `AI_RUNTIME_SECRET`, `AI_RATE_LIMIT_SALT`, and
`OPENROUTER_API_KEY` are non-empty in the pulled target environment. Local development may omit the
shared runtime configuration; it then uses the documented privacy-safe process-local limiter.
Production fails closed when shared rate-limit storage, its URL, salt, capability, or Admin
operational-control gateway is unavailable.

The 2026-08-19 Production incident returned HTTP 503 before provider selection because shared AI
runtime storage was not configured in the Next.js and Convex Production environments. Search
Vercel logs using request ID `req_d8c7f400-672d-476c-a015-4da669e61d35` for the captured boundary.
Source repair does not prove the hosted values have been installed; target configuration and a
revision-bound live smoke remain separate release evidence.

`src/lib/ai/runtimeService.ts` treats every shared rate-limit result as untrusted. It accepts only a
boolean `allowed` plus finite non-negative `remaining` and `retryAfterSec` values. A malformed result
fails closed; telemetry persistence remains best effort and cannot replace or break a user stream.

An exact Admin reads the last 7 days under **Settings, Health** (`convex/crm/health.ts`): answers,
failures, time taken and, for Concierge, whether a finished answer looked up the approved facts
(`usedApprovedFacts`). An answer recorded before that field, and every Journey Planner answer, reads
"Unknown".

The shared AI bucket is the first compatibility pilot for the exactly pinned
`@convex-dev/rate-limiter@0.4.3` component. The app-owned `aiRuntime.consumeRateLimit` mutation keeps
its secret, privacy-safe HMAC key, arguments, and return shape; browsers and Next.js never call the
component directly. Its fixed window starts on first use so existing limit/reset/retry units remain
stable. Target-neutral registered tests mount the real component and prove independent keys,
concurrent consumption, reset timing, and fail-closed validation.

Component rollout remains deployment-specific. Mount and pilot it first on an explicitly named
non-production Convex deployment, generate the checked binding only for that classified target,
and run an authorized burst smoke. Retain legacy AI bucket rows and cleanup through at least one
full retention window; do not remove the old table/cron or migrate inbound intent, private-file, or
Sacred Bharat invite lanes until the AI pilot has target evidence. Production adoption and legacy
deletion are separate approvals.

## Canonical grounding and offline proof

Concierge company, service, destination, contact, and published pilgrimage facts come through
`src/lib/ai/canonicalPublicFacts.ts`. That adapter projects the same versioned modules consumed by
the public UI; it does not copy another catalog. All of them are in the model's instructions, so an
answer costs one request and no lookup step. A test keeps the sheet small. Missing or conflicting
facts require Citius-team confirmation.

Greetings, thanks and "what is your phone number" are answered by the site itself
(`src/lib/ai/siteAnswers.ts`) and cost no request.

Run `bun run ai:grounding-check` for the deterministic, provider-free grounding gate. Its fixed cases
cover company claims, all eleven services, destination spelling/content, office contacts, published
pilgrimage fields, live commercial uncertainty, visa/legal limits, and restricted-record refusal.
The command needs no provider key, network, Convex target, or customer data and must score `1`.

This gate deliberately contains no RAG, vector store, embedding, CMS replication, or private data.
The facts are few enough to send whole. A future retrieval system requires separate
product, privacy, source-freshness, deletion, index, target, and benchmark authority.

## How an answer travels

1. `src/app/api/chat/route.js` checks the pause switch and the security check side by side. Both must
   pass before the question counts against the visitor's limit. The switch is read once more, last,
   before the model is asked. The Journey Planner route does the same. The security token works once.
   While the switch is off it is still sent to Cloudflare and used up, but nothing counts against the
   visitor's limit and no model is asked.
2. `src/lib/ai/providerStream.ts` asks the first model in `src/lib/ai/runtimePolicy.ts`. It asks the
   next one when nobody asked so far can be counted on: each has failed, or has said nothing for 1.8
   seconds. The first to speak gives the whole answer and the others are stopped. A refusal (404,
   429) moves on at once, also while an earlier model is still silent, and
   `modelAvailability.ts` leaves that model alone for a while. That memory is per server process.
3. In the browser, `src/lib/ai/answerClient.ts` reads the stream and `answerReveal.ts` draws it, once
   per frame. `answerPace.ts` holds every rule for how fast words appear. The provider sends words
   in bursts; the pace spreads a burst over the wait for the next one and never delays the end by
   more than about a tenth of a second.
4. If a Concierge answer is cut off, the browser waits up to 30 seconds until the site can be reached
   (`/favicon.ico`, which costs nothing) and then asks for the rest. That is a new question to every
   check above. Words the model says again are held back (`answerJoin.ts`). A Journey Planner answer
   does not go on; its words stay, with a way to try again.
5. The chat is saved in the tab when an answer ends or the page is left, not while words appear.

Stop, a closed tab, and leaving the page stop the request to the model. On Vercel this needs
`supportsCancellation` for both routes in `vercel.json`. A local server cannot prove that setting:
after a deploy, press Stop during a long answer and check that the telemetry row says `interrupted`.

## What one question may cost

One question costs at most **3 model requests** in our own browser code, going on after a lost
connection included. The rule is in `src/lib/ai/requestAllowance.ts`.

- The server never asks more than 3 models for one request, whatever the browser says.
- The server **cannot know** that a request goes on with an earlier question. The browser keeps the
  count and sends what is left. The server says how many models it asked just before the first word.
  A request that is lost before that may have cost all it was given, so the browser counts it as all
  and does not ask again by itself. The visitor sees why, with a way to try again.
- A changed browser can lie about what is left. It then gets what a new question gets: 3 per request,
  within the same limit of 20 requests in 10 minutes and with a new security token each time. A copy
  of a request that the network sends twice is refused, because its token is already used.

## Free models and the daily allowance

Only `:free` models are allowed; the policy refuses to load with any other. OpenRouter counts free
requests per account and UTC day: 50, or 1,000 once the account has ever bought 10 dollars of
credit. Every site and script that uses the same account shares them.

- **A model is no longer free.** Visitors notice nothing, because the next one answers. Staff see
  `fallback: true` on most telemetry rows. `bun run ai:models-check` names the missing model from
  the public catalogue, without a key or a request. Run it before each release and when fallbacks
  rise.
- **Choosing a replacement.** Only NVIDIA models: the privacy policy names NVIDIA as the company that
  receives what visitors type, and a test holds the two together. Another company needs the owner's
  approval and new policy text first. Try the model with the real instructions and
  `reasoning.effort: "none"`; some models refuse that setting.
- **The allowance is used up.** No other model is tried. The visitor gets the office numbers and the
  contact button at once, and telemetry says `finishReason: "free-allowance-used-up"`.

## Rotation

1. Generate new high-entropy values for `AI_RUNTIME_SECRET` and `AI_RATE_LIMIT_SALT`; do not paste them into source, chat, logs, or command history retained by the repository.
2. Set the new `AI_RUNTIME_SECRET` in Convex and the Next.js server environment. Set the new `AI_RATE_LIMIT_SALT` only in the Next.js server environment.
3. Redeploy Convex functions and Next.js within the same maintenance window. During a mismatched interval, AI requests fail closed rather than bypassing the shared limiter.
4. Run the manifest preflight and the authorized post-deploy smoke below.
5. Revoke the old values after both surfaces pass. Record only rotation time, operator, environment, and pass/fail—not values.

## Authorized post-deploy smoke

Live checks require separate authorization and valid deployment access.

- Open Concierge, submit a non-sensitive travel question, confirm streaming completes, and verify a repeated burst eventually returns the safe rate-limit response.
- Press Stop during a long answer and confirm that the telemetry row says `interrupted`.
- Open Sacred Bharat Journey Planner, request a non-sensitive itinerary, and confirm its separate bucket streams a result.
- Verify the deployment logs and telemetry contain feature, model, latency, terminal state, use of the approved facts, and token counts only—no prompt, response, raw client key, capability, or salt.
- Temporarily test an unconfigured preview environment and confirm both routes show the actionable unavailable response without exposing the missing key name or value.
- Confirm the salt change creates new privacy-safe hashes and that expired buckets remain cleanup-eligible.

Do not infer these live results from local tests.
