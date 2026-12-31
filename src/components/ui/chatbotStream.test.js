import { afterEach, describe, expect, mock, test } from "bun:test";
import { streamChatResponse } from "./chatbotStream";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function ask(responses) {
  const bodies = [];
  const requests = responses.values();
  globalThis.fetch = mock((_url, init) => {
    bodies.push(JSON.parse(init.body));
    return Promise.resolve(requests.next().value);
  });
  let tokens = 0;
  const answer = streamChatResponse({
    id: "answer",
    messages: [{ id: "q", parts: [{ text: "Goa?", type: "text" }], role: "user" }],
    onMessage: () => undefined,
    signal: new AbortController().signal,
    takeSecurityToken: () => {
      tokens += 1;
      return Promise.resolve(`token-${tokens}`);
    },
  });
  return { answer, bodies };
}

describe("Asking the Concierge", () => {
  test("sends the one-time bot check with the question", async () => {
    const { answer, bodies } = ask([new Response(null, { status: 403 })]);
    expect((await answer).terminalState).toBe("failed");
    expect(bodies).toEqual([
      {
        messages: [{ id: "q", parts: [{ text: "Goa?", type: "text" }], role: "user" }],
        requestsLeft: 3,
        turnstileToken: "token-1",
      },
    ]);
  });

  test("a stream that fails half way says why, with the reference to look it up by", async () => {
    const { answer } = ask([
      new Response('data: {"type":"error","errorText":"The provider stopped early."}\n\n', {
        headers: { "x-request-id": "req_stream_123" },
      }),
    ]);
    expect((await answer).parts).toEqual([
      {
        id: "error",
        text: "The provider stopped early. Reference: req_stream_123",
        type: "error",
      },
    ]);
  });

  test.each([
    [400, "could not read that request"],
    [401, "could not verify this request"],
    [403, "could not verify this request"],
    [500, "temporarily unavailable"],
    [502, "temporarily unavailable"],
    [429, "try again shortly"],
    [413, "Shorten it"],
    [503, "temporarily unavailable"],
  ])("a %i is explained in our own words", async (status, words) => {
    const { answer } = ask([new Response("provider secret", { status })]);
    const [part] = (await answer).parts;
    expect(part.type).toBe("error");
    expect(part.text).toContain(words);
    expect(part.text).not.toContain("secret");
  });
});
