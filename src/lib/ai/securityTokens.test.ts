import { describe, expect, test } from "bun:test";
import { SecurityTokens } from "./securityTokens";

const { signal } = new AbortController();

describe("One-use security tokens", () => {
  test("each is spent once, and spending one asks for the next", async () => {
    let asked = 0;
    const tokens = new SecurityTokens(() => {
      asked += 1;
    });
    tokens.put("one");
    expect(await tokens.take(signal)).toBe("one");
    expect(asked).toBe(1);
    const second = tokens.take(signal);
    tokens.put("two");
    expect(await second).toBe("two");
    expect(await tokens.take(signal, 1)).toBe("");
    expect(asked).toBe(2);
  });

  test("an expired token is not spent, and Stop ends the wait", async () => {
    const tokens = new SecurityTokens(() => undefined);
    tokens.put("old");
    tokens.clear();
    const stop = new AbortController();
    const waiting = tokens.take(stop.signal);
    stop.abort();
    expect(await waiting).toBe("");
  });
});
