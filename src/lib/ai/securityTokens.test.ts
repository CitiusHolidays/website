import { describe, expect, test } from "bun:test";
import { PretendClock } from "./pretendClock";
import { SecurityTokens } from "./securityTokens";

const { signal } = new AbortController();

describe("One-use security tokens", () => {
  test("each is spent once, and spending one asks for the next", async () => {
    let asked = 0;
    const clock = new PretendClock();
    const tokens = new SecurityTokens(
      () => {
        asked += 1;
      },
      clock.now,
      clock.wait
    );
    tokens.put("one");
    expect(await tokens.take(signal)).toBe("one");
    expect(asked).toBe(1);
    const second = tokens.take(signal);
    tokens.put("two");
    expect(await second).toBe("two");
    const third = tokens.take(signal);
    await clock.advance(12_000);
    expect(await third).toBe("");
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

  test("once stopped, nothing waits and no token is spent", async () => {
    const clock = new PretendClock();
    const tokens = new SecurityTokens(() => undefined, clock.now, clock.wait);
    expect(await tokens.take(AbortSignal.abort())).toBe("");
    expect(clock.waiting).toBe(0);
    tokens.put("kept");
    expect(await tokens.take(AbortSignal.abort())).toBe("");
    expect(await tokens.take(signal)).toBe("kept");
  });

  test("a token Cloudflare would refuse by now is not sent", async () => {
    const clock = new PretendClock();
    const tokens = new SecurityTokens(() => undefined, clock.now, clock.wait);
    tokens.put("old");
    await clock.advance(5 * 60_000);
    const taken = tokens.take(signal);
    tokens.put("new");
    expect(await taken).toBe("new");
  });
});
