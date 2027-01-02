import { expect, test } from "bun:test";
import { api } from "@convex/_generated/api";
import { fromAny } from "@total-typescript/shoehorn";
import type { ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError, type Value } from "convex/values";
import { speaksToOlderServers } from "./olderServer";

type Args = Record<string, Value>;
/** What a browser hears in production of any fault that is not a `ConvexError`. */
const HIDDEN = () => new Error("[CONVEX] [Request ID: 1] Server Error");
const MISSING = () => new Error("Server Error\nCould not find public function for 'crm/staff:x'");
const MARK = "crm/staff:comparesSaves";

/**
 * A client and what its server does. `save` refuses or answers each call; `ask` the questions, which
 * are noted too. Nothing of a refused call was done.
 */
function page({
  ask,
  save,
}: {
  ask: (name: string, asked: number) => Value;
  save: (args: Args) => Value;
}) {
  const sent: [string, Args][] = [];
  const asked: string[] = [];
  const note = async (reference: FunctionReference<"mutation">, args: Args) => {
    sent.push([getFunctionName(reference), args]);
    return await Promise.resolve(save(args));
  };
  const client = speaksToOlderServers(
    fromAny<ConvexReactClient, object>({
      action: note,
      mutation: note,
      query: async (reference: FunctionReference<"query">) => {
        const name = getFunctionName(reference);
        asked.push(name);
        return await Promise.resolve(ask(name, asked.filter((each) => each === name).length));
      },
    })
  );
  return { asked, client, sent };
}
const fail = (error: Error): never => {
  throw error;
};
const SAVED = { id: "hotel-1" };
/** The release before: it refuses a whole call for one argument, and has no mark. */
const older = (missing: () => Error) =>
  page({
    ask: (name) => (name === MARK ? fail(missing()) : null),
    save: (args) =>
      ["earlyCheckIn", "seenValues", "seenVersion"].some((name) => name in args && !args.hotelId)
        ? fail(HIDDEN())
        : SAVED,
  });

const several = { seenValues: { "guest-1": "" }, travelHub: "Delhi", travellerIds: ["guest-1"] };
const { seenValues: _seen, ...severalBefore } = several;
const hotel = (earlyCheckIn: boolean) => ({
  earlyCheckIn,
  jobCardId: "trip-1",
  lateCheckout: false,
  name: "Palm Hotel",
});

test("The right server gets everything in one call, and is asked nothing", async () => {
  const { asked, client, sent } = page({ ask: () => true, save: () => SAVED });
  await client.mutation(api.crm.travellers.updateMany, several);
  await client.mutation(api.crm.ops.createHotel, hotel(true));
  expect(sent).toEqual([
    ["crm/travellers:updateMany", several],
    ["crm/ops:createHotel", hotel(true)],
  ]);
  expect(asked).toEqual([]);
});

/** Every way in which the right server can fail to say that it is the right one. */
const DOUBTS = {
  "every question fails": () => fail(HIDDEN()),
  "the mark answers": () => true,
  "the mark fails once": (name, asked) => (name === MARK && asked === 1 ? fail(HIDDEN()) : true),
  "the sign-in has run out": () => fail(new ConvexError("FORBIDDEN")),
} satisfies Record<string, (name: string, asked: number) => Value>;
for (const [doubt, ask] of Object.entries(DOUBTS)) {
  test(`The right server fails at a save, and ${doubt}: it is sent once, with what was seen`, async () => {
    const fault = HIDDEN();
    const { client, sent } = page({ ask, save: () => fail(fault) });
    await expect(client.mutation(api.crm.travellers.updateMany, several)).rejects.toBe(fault);
    await expect(
      client.action(api.crm.passportActions.removePassport, {
        seenVersion: "7",
        travellerId: "guest-1",
      })
    ).rejects.toBe(fault);
    expect(sent.map(([, args]) => args)).toEqual([
      several,
      { seenVersion: "7", travellerId: "guest-1" },
    ]);
  });
}

test("Our own refusal goes to the person at once, and nothing is asked", async () => {
  const refusal = new ConvexError("Someone else changed this meanwhile.");
  const { asked, client, sent } = page({ ask: () => true, save: () => fail(refusal) });
  await expect(client.mutation(api.crm.travellers.updateMany, several)).rejects.toBe(refusal);
  expect([sent.length, asked]).toEqual([1, []]);
});

test("A call without anything new is sent once, whatever becomes of it", async () => {
  const { asked, client, sent } = older(MISSING);
  const fault = HIDDEN();
  const plain = page({ ask: () => true, save: () => fail(fault) });
  await client.mutation(api.crm.travellers.updateMany, severalBefore);
  await expect(plain.client.mutation(api.crm.travellers.updateMany, severalBefore)).rejects.toBe(
    fault
  );
  expect([sent.length, asked, plain.sent.length, plain.asked]).toEqual([1, [], 1, []]);
});

for (const [words, missing] of Object.entries({ hidden: HIDDEN, shown: MISSING })) {
  test(`An older server, its errors ${words}, gets it again without what it does not know`, async () => {
    const { client, sent } = older(missing);
    await client.mutation(api.crm.travellers.updateMany, several);
    await client.action(api.crm.passportActions.removePassport, {
      seenVersion: "7",
      travellerId: "guest-1",
    });
    expect(sent.map(([, args]) => args)).toEqual([
      several,
      severalBefore,
      { seenVersion: "7", travellerId: "guest-1" },
      { travellerId: "guest-1" },
    ]);
  });

  test(`An older server, its errors ${words}, hears of an early check-in in a second call`, async () => {
    const { client, sent } = older(missing);
    const plain = ["crm/ops:createHotel", { jobCardId: "trip-1", name: "Palm Hotel" }];
    expect(await client.mutation(api.crm.ops.createHotel, hotel(true))).toEqual(fromAny(SAVED));
    await client.mutation(api.crm.ops.createHotel, hotel(false));
    expect(sent).toEqual(
      fromAny([
        ["crm/ops:createHotel", hotel(true)],
        plain,
        ["crm/ops:updateHotel", { earlyCheckIn: true, hotelId: "hotel-1", lateCheckout: false }],
        ["crm/ops:createHotel", hotel(false)],
        plain,
      ])
    );
  });
}

test("An older server refuses the early check-in of a new hotel: the hotel goes again, so the next Save makes one", async () => {
  const hotels = new Set<string>();
  let refusals = 1;
  const { client } = page({
    ask: (name) => (name === MARK ? fail(MISSING()) : null),
    save: (args) => {
      if (args.hotelId) {
        const made = String(args.hotelId);
        if (!("earlyCheckIn" in args)) {
          hotels.delete(made);
        } else if (refusals > 0) {
          refusals -= 1;
          return fail(HIDDEN());
        }
        return { id: made };
      }
      if ("earlyCheckIn" in args) {
        return fail(HIDDEN());
      }
      const id = `hotel-${hotels.size + 1}`;
      hotels.add(id);
      return { id };
    },
  });
  const save = () => client.mutation(api.crm.ops.createHotel, hotel(true));
  await expect(save()).rejects.toThrow("Server Error");
  expect(hotels.size).toBe(0);
  await save();
  expect(hotels.size).toBe(1);
});

test("An older server is not asked again to compare a field that it cannot", async () => {
  const { client, sent } = page({
    ask: () => fail(MISSING()),
    save: ({ seen }) =>
      JSON.stringify(seen).includes("externalProfileId")
        ? fail(
            new ConvexError(
              "This form cannot check externalProfileId. Reload the page and try again."
            )
          )
        : SAVED,
  });
  const link = { externalProfileId: "guide-1", tourManagerId: "old-1" };
  const before = { externalProfileId: "", staffId: "" };
  await client.mutation(api.crm.ops.updateTourManager, { ...link, seen: before });
  expect(sent.map(([, args]) => args)).toEqual([
    { ...link, seen: before },
    { ...link, seen: { staffId: "" } },
  ]);
});
