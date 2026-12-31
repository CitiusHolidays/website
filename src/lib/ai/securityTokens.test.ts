import { describe, expect, test } from "bun:test";
import { PretendClock } from "./pretendClock";
import { SecurityTokens } from "./securityTokens";

const { signal } = new AbortController();

/** A widget that gives a new token one second after it is asked, while the window is open. */
function visit() {
  const clock = new PretendClock();
  const window = { isOpen: true };
  let made = 0;
  const make = () => {
    clock.wait(1000, signal).then(() => {
      if (window.isOpen) {
        made += 1;
        tokens.put(`token-${made}`);
      }
    });
  };
  const tokens = new SecurityTokens(make, clock.now, clock.wait);
  make();
  const take = async () => {
    const askedAt = clock.time;
    let answer: { afterMs: number; token: string } | undefined;
    tokens.take(signal).then((token) => {
      answer = { afterMs: clock.time - askedAt, token };
    });
    await clock.advance(12_000);
    return answer;
  };
  return { clock, make, take, tokens, window };
}

describe("One-use security tokens", () => {
  test("each is spent once, and spending one asks for the next", async () => {
    const { clock, take } = visit();
    await clock.advance(1000);
    expect(await take()).toEqual({ afterMs: 0, token: "token-1" });
    expect(await take()).toEqual({ afterMs: 0, token: "token-2" });
  });

  test("a question asked before the check is done waits for it, for 12 s at most", async () => {
    const quick = visit();
    expect(await quick.take()).toEqual({ afterMs: 1000, token: "token-1" });
    const closed = visit();
    closed.window.isOpen = false;
    expect(await closed.take()).toEqual({ afterMs: 12_000, token: "" });
  });

  test.each([100, 235, 245, 279, 285, 299, 301, 600, 3600])(
    "after %i s in an open window a question goes out at once, with a young token",
    async (idle) => {
      const { clock, take, tokens } = visit();
      const madeAt = new Map<string, number>();
      const put = tokens.put.bind(tokens);
      tokens.put = (token) => {
        madeAt.set(token, clock.time);
        put(token);
      };
      await clock.advance(1000 + idle * 1000);
      const askedAt = clock.time;
      const taken = await take();
      expect(taken?.afterMs).toBe(0);
      expect(askedAt - (madeAt.get(taken?.token ?? "") ?? Number.NEGATIVE_INFINITY)).toBeLessThan(
        280_000
      );
    }
  );

  test("after sleep the old token is thrown away and the new one takes a second", async () => {
    const { clock, take } = visit();
    await clock.advance(1000);
    // Asleep, nothing runs, but the clock on the wall goes on.
    clock.time += 3_600_000;
    expect(await take()).toEqual({ afterMs: 1000, token: "token-2" });
    // Awake for a moment before the question, it is already there.
    clock.time += 3_600_000;
    await clock.advance(12_000);
    expect((await take())?.afterMs).toBe(0);
  });

  test("the token in hand stays when a new one does not come", async () => {
    const { clock, take, window } = visit();
    await clock.advance(1000);
    window.isOpen = false;
    await clock.advance(270_000);
    expect(await take()).toEqual({ afterMs: 0, token: "token-1" });
  });

  test("closed for long and opened again, the window's new check is used", async () => {
    const { clock, make, take, window } = visit();
    await clock.advance(1000);
    window.isOpen = false;
    await clock.advance(400_000);
    window.isOpen = true;
    make();
    expect(await take()).toEqual({ afterMs: 1000, token: "token-2" });
  });

  test("once stopped, nothing waits and no token is spent", async () => {
    const { clock, take, tokens } = visit();
    const stop = new AbortController();
    const waiting = tokens.take(stop.signal);
    stop.abort();
    expect(await waiting).toBe("");
    await clock.advance(1000);
    expect(await tokens.take(AbortSignal.abort())).toBe("");
    expect(await take()).toEqual({ afterMs: 0, token: "token-1" });
  });
});
