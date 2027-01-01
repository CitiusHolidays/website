import { api } from "@convex/_generated/api";
import { actor, harness, seed } from "@convex/crm/appTrip.fixture";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * What an Admin reads under Settings, Health, after a question went the whole way: the route, the
 * stand-in models, the record in Convex and the query of the page. Only OpenRouter is made up.
 */

const CONVEX_URL = "https://convex.test";
const GAP_MS = 150;
const FIRST = "nvidia/nemotron-3.5-super-vl:free";
type Reply =
  | "answers"
  | "breaks with an error"
  | "day used up"
  | "fails"
  | "goes on"
  | "line lost"
  | "silent";

interface Choice {
  delta: { content?: string; role?: string };
  finish_reason: string | null;
}

const line = (model: string, choice: Choice) =>
  `data: ${JSON.stringify({
    choices: [{ index: 0, ...choice }],
    created: 1,
    id: "gen",
    model,
    object: "chat.completion.chunk",
  })}\n\n`;
const word = (model: string, content: string) =>
  line(model, { delta: { content, role: "assistant" }, finish_reason: null });

/** OpenRouter's side of one request. */
function modelReply(model: string, reply: Reply, signal: AbortSignal | null | undefined) {
  if (reply === "fails") {
    return Response.json({ error: { code: 500, message: "Upstream error" } }, { status: 500 });
  }
  if (reply === "day used up") {
    const message = "Rate limit exceeded: free-models-per-day.";
    return Response.json({ error: { code: 429, message } }, { status: 429 });
  }
  const text = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      signal?.addEventListener("abort", () => controller.error(signal.reason), { once: true });
      if (reply === "silent") {
        return;
      }
      controller.enqueue(text.encode(word(model, "Ladakh is ")));
      if (reply === "goes on") {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, GAP_MS));
      if (reply === "line lost") {
        controller.error(new TypeError("terminated"));
        return;
      }
      if (reply === "breaks with an error") {
        // The status is 200 by now, so OpenRouter reports it inside the stream.
        const error = { code: 502, message: "Provider disconnected" };
        controller.enqueue(text.encode(`data: ${JSON.stringify({ error })}\n\n`));
        controller.close();
        return;
      }
      controller.enqueue(text.encode(word(model, "best in June.")));
      controller.enqueue(text.encode(line(model, { delta: {}, finish_reason: "stop" })));
      controller.enqueue(text.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

let asked: string[];
let replies: Partial<Record<string, Reply>>;
let otherwise: Reply;
let t: ReturnType<typeof harness>;

beforeEach(async () => {
  asked = [];
  replies = {};
  otherwise = "answers";
  // The server remembers which models failed, so every test gets a server of its own.
  vi.resetModules();
  vi.stubEnv("AI_RATE_LIMIT_SALT", "salt");
  vi.stubEnv("AI_RUNTIME_SECRET", "secret");
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", CONVEX_URL);
  vi.stubEnv("OPENROUTER_API_KEY", "made-up");
  t = harness();
  rateLimiterTest.register(t, "rateLimiter");
  await seed(t);
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("staffUsers").collect()) {
      if (row.email.startsWith("sales@")) {
        // biome-ignore lint/performance/noAwaitInLoops: There is one.
        await ctx.db.patch("staffUsers", row._id, { roles: ["Admin"] });
      }
    }
  });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body));
    if (url === `${CONVEX_URL}/api/mutation`) {
      const value = await t.mutation(makeFunctionReference<"mutation">(body.path), body.args[0]);
      return Response.json({ logLines: [], status: "success", value });
    }
    if (url.startsWith("https://openrouter.ai/")) {
      asked.push(body.model);
      return modelReply(body.model, replies[body.model] ?? otherwise, init?.signal);
    }
    throw new Error(`Nothing else may be called: ${url}`);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const FEATURES = {
  concierge: {
    ask: async (request: Request) =>
      (await import("@/app/api/chat/route")).handleChatRequest(request),
    body: (text: string) => ({
      messages: [{ id: "1", parts: [{ text, type: "text" }], role: "user" }],
    }),
  },
  journeyPlanner: {
    ask: async (request: Request) =>
      (await import("@/app/api/sacred-bharat/journey-planner/route")).handleJourneyPlannerRequest(
        request
      ),
    body: () => ({ focusTempleId: "kedarnath", visitedTempleIds: [] }),
  },
} as const;
type Feature = keyof typeof FEATURES;

function send(feature: Feature, text = "When is Ladakh open?", signal?: AbortSignal) {
  return FEATURES[feature].ask(
    new Request("http://localhost/api", {
      body: JSON.stringify(FEATURES[feature].body(text)),
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal,
    })
  );
}

async function health(feature: Feature) {
  const { answers } = await actor(t, "sales").query(api.crm.health.lastWeek, { at: Date.now() });
  const other = answers.find((row) => row.feature !== feature);
  expect(other).toMatchObject({ failed: 0, finished: 0, stopped: 0 });
  return answers.find((row) => row.feature === feature);
}

describe.each(["concierge", "journeyPlanner"] as const)(
  "Health after a question: %s",
  (feature) => {
    test("a normal answer is one answered, timed to its last word", async () => {
      const startedAt = Date.now();
      expect(await (await send(feature)).text()).toContain("best in June.");
      const took = Date.now() - startedAt;
      const counts = await health(feature);
      expect(counts).toMatchObject({ failed: 0, finished: 1, stopped: 0 });
      expect(counts?.typicalMs).toBeGreaterThanOrEqual(GAP_MS - 10);
      expect(counts?.typicalMs).toBeLessThanOrEqual(took);
    });

    test("a silent first model and a second one are one answered, with the wait in its time", async () => {
      replies[FIRST] = "silent";
      expect(await (await send(feature)).text()).toContain("best in June.");
      expect(asked).toHaveLength(2);
      const counts = await health(feature);
      expect(counts).toMatchObject({ failed: 0, finished: 1, stopped: 0 });
      expect(counts?.typicalMs).toBeGreaterThanOrEqual(1700 + GAP_MS);
    });

    test("when every model fails it is one failed", async () => {
      otherwise = "fails";
      await (await send(feature)).text();
      expect(asked).toHaveLength(3);
      expect(await health(feature)).toMatchObject({
        failed: 1,
        finished: 0,
        stopped: 0,
        typicalMs: null,
      });
    });

    test("the day's allowance used up is one failed, though the visitor gets an answer", async () => {
      otherwise = "day used up";
      expect(await (await send(feature)).text()).toContain("The Citius team can.");
      expect(asked).toHaveLength(1);
      expect(await health(feature)).toMatchObject({ failed: 1, finished: 0, stopped: 0 });
    });

    test.each(["breaks with an error", "line lost"] as const)(
      "a model that breaks off after its first words is one failed: %s",
      async (reply) => {
        otherwise = reply;
        const seen = await (await send(feature)).text();
        expect(seen).toContain("Ladakh is");
        // The visitor keeps the words and is told that the answer was cut off.
        expect(seen).toContain('{"reason":"timeout","type":"abort"}');
        expect(asked).toHaveLength(1);
        expect(await health(feature)).toMatchObject({ failed: 1, finished: 0, stopped: 0 });
      }
    );

    test("a model that stalls after its first words is one stopped early", async () => {
      const { AI_RUNTIME_POLICIES } = await import("@/lib/ai/runtimePolicy");
      Object.assign(AI_RUNTIME_POLICIES[feature], { gapTimeoutMs: 300 });
      otherwise = "goes on";
      const seen = await (await send(feature)).text();
      expect(seen).toContain("Ladakh is");
      expect(seen).toContain('{"reason":"timeout","type":"abort"}');
      expect(await health(feature)).toMatchObject({ failed: 0, finished: 0, stopped: 1 });
    });

    test("Stop is one stopped early", async () => {
      otherwise = "goes on";
      const visitor = new AbortController();
      const reader = (await send(feature, undefined, visitor.signal)).body
        ?.pipeThrough(new TextDecoderStream())
        .getReader();
      let seen = "";
      while (!seen.includes("Ladakh is")) {
        // biome-ignore lint/performance/noAwaitInLoops: One stream is read in order.
        seen += (await reader?.read())?.value ?? "";
      }
      visitor.abort();
      await vi.waitFor(async () =>
        expect(await health(feature)).toMatchObject({ failed: 0, finished: 0, stopped: 1 })
      );
    });
  }
);

test("an answer the site gives without a model is not counted", async () => {
  expect(await (await send("concierge", "hello")).text()).toContain("welcome to Citius");
  expect(asked).toEqual([]);
  expect(await health("concierge")).toMatchObject({
    failed: 0,
    finished: 0,
    lastAt: null,
    stopped: 0,
  });
});

test("the website from before still gets its record in while a release is under way", async () => {
  const record = makeFunctionReference<"mutation">("aiRuntime:recordTelemetry");
  await t.mutation(record, {
    fallback: false,
    feature: "concierge",
    latencyMs: 1200,
    model: "synthetic",
    secret: "secret",
    terminalState: "completed",
    usedApprovedFacts: true,
  });
  // An open old page needs both numbers, and says "Unknown" for two zeros.
  expect(await health("concierge")).toMatchObject({ finished: 1, withFacts: 0, withoutFacts: 0 });
});
