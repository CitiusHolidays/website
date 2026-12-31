import { expect, test } from "bun:test";
import { type Cross, finalRefusalsAreFinal, inEveryOrder, underEveryFault } from "./faultHarness";

/** A pretend payment: the service charges, then we write it down. */
interface Shop {
  charges: string[];
  saved: string[];
}
const shop = (): Promise<Shop> => Promise.resolve({ charges: [], saved: [] });
const onceEach = ({ charges, saved }: Shop) => {
  expect({ charges, saved }).toEqual({ charges: ["key-1"], saved: ["key-1"] });
};
const charge = (cross: Cross, world: Shop, key: string) =>
  cross("charge", () => {
    if (!world.charges.includes(key)) {
      world.charges.push(key);
    }
    return Promise.resolve();
  });
const save = (cross: Cross, world: Shop, key: string) =>
  cross("save", () => {
    if (!world.saved.includes(key)) {
      world.saved.push(key);
    }
    return Promise.resolve();
  });

test("Work that keeps its key passes, and its steps are found", async () => {
  const steps = await underEveryFault({
    check: onceEach,
    start: shop,
    work: async (world, cross) => {
      await charge(cross, world, "key-1");
      await save(cross, world, "key-1");
    },
  });
  expect(steps).toEqual(["charge", "save"]);
});

test("A second charge after a lost answer is found, and says how to repeat it", async () => {
  let tries = 0;
  const doubled = underEveryFault({
    check: ({ charges }) => expect(charges).toHaveLength(1),
    start: shop,
    work: async (world, cross) => {
      if (world.saved.length > 0) {
        return;
      }
      tries += 1;
      await charge(cross, world, `key-${tries}`);
      await save(cross, world, "key-1");
    },
  });
  await expect(doubled).rejects.toThrow('FAULT="1 after"');
});

test("Work that marks itself done too early is found stuck", async () => {
  const stuck = underEveryFault({
    check: onceEach,
    start: shop,
    work: async (world, cross) => {
      if (world.saved.length > 0) {
        return;
      }
      await save(cross, world, "key-1");
      await charge(cross, world, "key-1");
    },
  });
  await expect(stuck).rejects.toThrow("step 1 of 2 (save) did its work and its answer was lost");
});

test("What must hold before anybody tries again is checked too", async () => {
  const open = underEveryFault({
    check: onceEach,
    checkBroken: ({ charges, saved }) => expect(charges.length).toBe(saved.length),
    start: shop,
    work: async (world, cross) => {
      await charge(cross, world, "key-1");
      await save(cross, world, "key-1");
    },
  });
  await expect(open).rejects.toThrow("Right after a fault");
});

const MESSAGES = [
  { by: 100, name: "paid" },
  { by: -40, name: "refunded" },
];

test("Messages that add up in any order pass; a balance that stops at zero does not", async () => {
  const start = () => Promise.resolve({ balance: 0, seen: new Set<string>() });
  const inOrder = (lowest: number) =>
    inEveryOrder({
      deliver: (world, { by, name }) => {
        if (!world.seen.has(name)) {
          world.seen.add(name);
          world.balance = Math.max(lowest, world.balance + by);
        }
        return Promise.resolve();
      },
      messages: MESSAGES,
      result: ({ balance }) => Promise.resolve(String(balance)),
      start,
    });
  await inOrder(Number.NEGATIVE_INFINITY);
  await expect(inOrder(0)).rejects.toThrow("As: refunded, paid, refunded");
});

test("A refusal called final that staff can clear is found", async () => {
  const start = () => Promise.resolve({ seats: 1 });
  const remedies = {
    "raise the seats": (world: { seats: number }) => {
      world.seats = 2;
      return Promise.resolve();
    },
  };
  const attempt =
    (said: "refused for good" | "refused for now") =>
    ({ seats }: { seats: number }) =>
      Promise.resolve(seats < 2 ? said : ("accepted" as const));
  await finalRefusalsAreFinal({
    attempt: attempt("refused for now"),
    remedies,
    start,
  });
  await expect(
    finalRefusalsAreFinal({
      // Final means final: the work remembers its refusal.
      attempt: (() => {
        let refused = false;
        return ({ seats }: { seats: number }) => {
          refused ||= seats < 2;
          return Promise.resolve(refused ? "refused for good" : "accepted");
        };
      })(),
      remedies,
      start,
    })
  ).rejects.toThrow("Call it retryable");
});
