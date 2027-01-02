import { expect, test } from "bun:test";
import { api } from "@convex/_generated/api";
import { fromAny } from "@total-typescript/shoehorn";
import type { ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import { speaksToOlderServers } from "./olderServer";

type Args = Record<string, Value>;

/** A client of a server that compares, or of an older one, which has no such function to ask. */
function page({ compares }: { compares: boolean }) {
  const sent: [string, Args][] = [];
  const note = (reference: FunctionReference<"mutation">, args: Args) => {
    sent.push([getFunctionName(reference), args]);
    return Promise.resolve({ id: "hotel-1" });
  };
  const client = speaksToOlderServers(
    fromAny<ConvexReactClient, object>({
      action: note,
      mutation: note,
      query: () =>
        compares ? Promise.resolve(true) : Promise.reject(new Error("Could not find function")),
    })
  );
  return { client, sent };
}
const several = { seenValues: { "guest-1": "" }, travelHub: "Delhi", travellerIds: ["guest-1"] };
const hotel = (earlyCheckIn: boolean) => ({
  earlyCheckIn,
  jobCardId: "trip-1",
  lateCheckout: false,
  name: "Palm Hotel",
});

test("A server that compares gets everything", async () => {
  const { client, sent } = page({ compares: true });
  await client.mutation(api.crm.travellers.updateMany, several);
  await client.mutation(api.crm.ops.createHotel, hotel(true));
  expect(sent).toEqual([
    ["crm/travellers:updateMany", several],
    ["crm/ops:createHotel", hotel(true)],
  ]);
});

test("An older server gets nothing that it does not know", async () => {
  const { client, sent } = page({ compares: false });
  await client.mutation(api.crm.travellers.updateMany, several);
  const { seenValues: _seen, ...known } = several;
  expect(sent).toEqual([["crm/travellers:updateMany", known]]);
});

test("An older server hears of an early check-in in a second call, and of none in no call", async () => {
  const { client, sent } = page({ compares: false });
  const plain: (typeof sent)[number] = [
    "crm/ops:createHotel",
    { jobCardId: "trip-1", name: "Palm Hotel" },
  ];
  expect(await client.mutation(api.crm.ops.createHotel, hotel(true))).toEqual(
    fromAny({ id: "hotel-1" })
  );
  await client.mutation(api.crm.ops.createHotel, hotel(false));
  expect(sent).toEqual([
    plain,
    ["crm/ops:updateHotel", { earlyCheckIn: true, hotelId: "hotel-1", lateCheckout: false }],
    plain,
  ]);
});

test("An older server is not asked to compare a field that it cannot", async () => {
  const { client, sent } = page({ compares: false });
  const link = { externalProfileId: "guide-1", tourManagerId: "old-1" };
  await client.mutation(api.crm.ops.updateTourManager, {
    ...link,
    seen: { externalProfileId: "", staffId: "" },
  });
  expect(sent).toEqual([["crm/ops:updateTourManager", { ...link, seen: { staffId: "" } }]]);
});
