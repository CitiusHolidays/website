import { describe, expect, test } from "bun:test";
import { PretendClock } from "./pretendClock";
import { SecurityTokens } from "./securityTokens";

const { signal } = new AbortController();

/** What a check does. `hangs` is what Cloudflare's own widget does without a connection. */
type Check = "fails" | "hangs" | "needs a person" | "works";

interface CheckWindow {
  /** How many checks have begun. */
  checks: number;
  isOpen: boolean;
  later: Check;
}

/**
 * A widget that gives a new token one second after it is asked, while the window is open. `checks`
 * says what the first ones do instead, and `later` what the rest do.
 */
function visit(...checks: Check[]) {
  const clock = new PretendClock();
  const window: CheckWindow = { checks: 0, isOpen: true, later: "works" };
  let made = 0;
  const make = async () => {
    if (!window.isOpen) {
      return;
    }
    window.checks += 1;
    const mine = window.checks;
    const check = checks.shift() ?? window.later;
    tokens.started();
    await clock.wait(1000, signal);
    // A check that was replaced says nothing more.
    if (!window.isOpen || mine !== window.checks) {
      return;
    }
    if (check === "fails") {
      tokens.failed();
    } else if (check === "needs a person") {
      tokens.needsPerson();
    } else if (check === "works") {
      made += 1;
      tokens.put(`token-${made}`);
    }
  };
  const tokens = new SecurityTokens(make, clock.now, clock.wait);
  make();
  /** Asks, and says what came of it once the longest wait is over. */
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

  test.each(["fails", "hangs"] as const)(
    "a check that %s while nobody waits is started again by the next question",
    async (check) => {
      const { clock, take } = visit("works", check);
      await clock.advance(1000);
      expect(await take()).toEqual({ afterMs: 0, token: "token-1" });
      expect(await take()).toEqual({ afterMs: 1000, token: "token-2" });
    }
  );

  test("a check that fails twice while a question waits, then works, still answers it", async () => {
    const { clock, take } = visit("fails", "fails", "fails");
    await clock.advance(1000);
    // Asked at once, again after two seconds and after four, and that one takes a second.
    expect(await take()).toEqual({ afterMs: 5000, token: "token-1" });
  });

  test("when the connection is back a lost check is started again before anyone asks", async () => {
    const { clock, take, tokens } = visit("works", "hangs");
    await clock.advance(1000);
    await take();
    tokens.online();
    await clock.advance(1000);
    expect(await take()).toEqual({ afterMs: 0, token: "token-2" });
  });

  test("a question that waits goes out when the connection comes back", async () => {
    const { clock, take, tokens } = visit("hangs");
    clock.wait(3000, signal).then(() => tokens.online());
    expect(await take()).toEqual({ afterMs: 4000, token: "token-1" });
  });

  test("a slow renewal is started again when the connection is back, a young token is kept", async () => {
    const { clock, tokens, window } = visit("works", "hangs");
    await clock.advance(1000);
    tokens.online();
    expect(window.checks).toBe(1);
    await clock.advance(245_000);
    expect(window.checks).toBe(2);
    tokens.online();
    expect(window.checks).toBe(3);
  });

  test("a check that a person is ticking is never replaced", async () => {
    const { clock, take, tokens, window } = visit("needs a person");
    expect(tokens.isBoxShown).toBe(false);
    await clock.advance(20_000);
    expect(tokens.isBoxShown).toBe(true);
    expect((await take())?.token).toBe("");
    tokens.online();
    expect((await take())?.token).toBe("");
    expect(window.checks).toBe(1);
    tokens.put("ticked");
    expect(await take()).toEqual({ afterMs: 0, token: "ticked" });
  });

  test("spending a token leaves the renewal that a person is ticking", async () => {
    const { clock, take, window } = visit("works", "needs a person");
    await clock.advance(250_000);
    expect(await take()).toEqual({ afterMs: 0, token: "token-1" });
    expect(window.checks).toBe(2);
  });

  test("a box that fails, or goes away with its window, no longer holds the check", async () => {
    const failed = visit("needs a person");
    await failed.clock.advance(1000);
    failed.tokens.failed();
    expect(failed.tokens.isBoxShown).toBe(false);
    expect(await failed.take()).toEqual({ afterMs: 1000, token: "token-1" });
    const closed = visit("needs a person", "hangs");
    await closed.clock.advance(1000);
    closed.make();
    await closed.clock.advance(6000);
    expect(await closed.take()).toEqual({ afterMs: 1000, token: "token-1" });
  });

  test("asking again and again without a connection stays calm", async () => {
    const { take, window } = visit("fails");
    window.later = "fails";
    for (let question = 1; question <= 5; question += 1) {
      const before = window.checks;
      // biome-ignore lint/performance/noAwaitInLoops: One question after another.
      expect(await take()).toEqual({ afterMs: 12_000, token: "" });
      expect(window.checks - before).toBeLessThanOrEqual(7);
    }
  });

  test("no timer goes on for a token that is gone", async () => {
    const { clock, tokens, window } = visit();
    await clock.advance(1000);
    expect(clock.waiting).toBe(1);
    tokens.clear();
    expect(clock.waiting).toBe(0);
    await clock.advance(600_000);
    expect(window.checks).toBe(1);
  });

  /** Every check takes `takes` ms. The first one after `token-1` began `age` ms before the question. */
  function slowLine(takes: number, deadFor = 0) {
    const clock = new PretendClock();
    let newest = 0;
    const tokens = new SecurityTokens(
      async () => {
        newest += 1;
        const mine = newest;
        const isLost = clock.time < deadFor;
        tokens.started();
        await clock.wait(takes, signal);
        if (mine === newest && !isLost) {
          tokens.put(`check-${mine}`);
        }
      },
      clock.now,
      clock.wait
    );
    tokens.put("first");
    const ask = async (limit = 12_000) => {
      const askedAt = clock.time;
      let answer: { afterMs: number; token: string } | undefined;
      tokens.take(signal).then((token) => {
        answer = { afterMs: clock.time - askedAt, token };
      });
      await clock.advance(0);
      while (!answer && clock.time < askedAt + limit) {
        // biome-ignore lint/performance/noAwaitInLoops: Time passes in steps.
        await clock.advance(50);
      }
      return answer;
    };
    return { ask, clock, tokens };
  }

  const AGES = [0, 250, 1000, 2200, 2999, 3000, 4000, 4999, 5000, 5700, 8000];

  test.each(AGES)(
    "a check that is lost without a sign is replaced by the question, %i ms after it began",
    async (age) => {
      const { ask, clock } = slowLine(1000, Math.max(age, 1));
      await ask();
      await clock.advance(age);
      expect(await ask()).toEqual({ afterMs: Math.max(0, 3000 - age) + 1000, token: "check-2" });
    }
  );

  test.each([6000, 8000, 9000].flatMap((takes) => AGES.map((age) => [takes, age] as const)))(
    "on a slow line a check of %i ms still answers a question asked after %i ms",
    async (takes, age) => {
      const { ask, clock } = slowLine(takes);
      await ask();
      await clock.advance(age);
      const answer = await ask();
      expect(answer?.token).toStartWith("check-");
      expect(answer?.afterMs).toBeLessThanOrEqual(12_000);
    }
  );

  test("a check of 11 seconds misses a quick question, and the next one gets it", async () => {
    const { ask } = slowLine(11_000);
    await ask();
    expect(await ask()).toEqual({ afterMs: 12_000, token: "" });
    expect((await ask())?.token).toStartWith("check-");
  });

  test("the connection is reported back too early: the next question replaces that check", async () => {
    const { ask, clock, tokens } = slowLine(1000, 4500);
    await ask();
    await clock.advance(2000);
    tokens.online();
    await clock.advance(2500);
    expect(await ask()).toEqual({ afterMs: 1500, token: "check-3" });
  });

  test("a check that goes on after the tick is not replaced while the question waits", async () => {
    const { clock, take, tokens, window } = visit("needs a person");
    await clock.advance(2000);
    tokens.ticked();
    clock.wait(8000, signal).then(() => tokens.put("ticked"));
    expect(await take()).toEqual({ afterMs: 8000, token: "ticked" });
    expect(window.checks).toBe(2);
  });
});
