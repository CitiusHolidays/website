import { afterEach, describe, expect, test } from "bun:test";
import { streamJourneyPlannerResponse } from "./journeyPlannerStream";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

async function shownFor(response) {
  globalThis.fetch = () => Promise.resolve(response);
  const message = await streamJourneyPlannerResponse({
    focusTempleId: "kailash-mansarovar",
    onMessage: () => undefined,
    signal: new AbortController().signal,
    visitedTempleIds: [],
  });
  expect(message.terminalState).toBe("failed");
  return message.parts.map((part) => part.text).join(" ");
}

const COULD_NOT_COMPLETE =
  "Sacred Bharat Journey Planner could not complete that response. Please try again.";

describe("Journey planner response errors", () => {
  test.each([
    ["a JSON error", Response.json({ error: "failed with secret-value" }, { status: 503 })],
    ["a plain body", new Response("failed with secret-value", { status: 502 })],
    ["an unknown JSON body", Response.json({ provider: "offline" }, { status: 500 })],
    ["an empty body", new Response(null, { status: 503 })],
  ])("Shows the same calm words for %s, never what the server said", async (_name, response) => {
    expect(await shownFor(response)).toBe(COULD_NOT_COMPLETE);
  });

  test("Keeps rate-limit and oversized-request recovery specific", async () => {
    expect(await shownFor(new Response(null, { status: 429 }))).toContain("try again shortly");
    expect(await shownFor(new Response(null, { status: 413 }))).toContain("Shorten it");
  });

  test("Sends the one-time bot check with the question", async () => {
    let body;
    globalThis.fetch = (_url, init) => {
      body = JSON.parse(init.body);
      return Promise.resolve(new Response(null, { status: 403 }));
    };
    await streamJourneyPlannerResponse({
      focusTempleId: "kailash-mansarovar",
      onMessage: () => undefined,
      signal: new AbortController().signal,
      turnstileToken: "challenge-token",
      visitedTempleIds: [],
    });
    expect(body).toEqual({
      focusTempleId: "kailash-mansarovar",
      turnstileToken: "challenge-token",
      visitedTempleIds: [],
    });
  });
});
