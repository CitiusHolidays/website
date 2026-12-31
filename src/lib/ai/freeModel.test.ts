import { afterEach, describe, expect, test } from "bun:test";
import { askFreeModel } from "./freeModel";

const originalFetch = globalThis.fetch;
const originalKey = process.env.OPENROUTER_API_KEY;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) {
    Reflect.deleteProperty(process.env, "OPENROUTER_API_KEY");
  } else {
    process.env.OPENROUTER_API_KEY = originalKey;
  }
});

describe("One request to one free model", () => {
  test("is never repeated behind our back, and does not pay for thinking nobody sees", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    const bodies: unknown[] = [];
    globalThis.fetch = Object.assign(
      (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return Promise.resolve(Response.json({ error: { message: "down" } }, { status: 503 }));
      },
      { preconnect: originalFetch.preconnect }
    );
    const { stream } = askFreeModel({
      instructions: "Be brief.",
      maxOutputTokens: 50,
      messages: [{ content: "Goa?", role: "user" }],
      model: "first:free",
      signal: new AbortController().signal,
      temperature: 0.3,
    });
    const types: string[] = [];
    for await (const { type } of stream) {
      types.push(type);
    }
    expect(types).toContain("error");
    expect(bodies).toEqual([
      expect.objectContaining({
        max_tokens: 50,
        model: "first:free",
        provider: { require_parameters: true },
        reasoning: { effort: "none", exclude: true },
      }),
    ]);
  });
});
