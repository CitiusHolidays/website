import { afterEach, expect, test } from "vitest";
import {
  endHarness,
  passportPage,
  person,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api } from "../_generated/api";
import { encryptPassportFields } from "../lib/encryption";

/** Last check: a waiting passport goes with a guest only when it has the guest's own number. Made-up people. */
afterEach(endHarness);

test.each([
  ["TBA", 1],
  ["To be shared", 1],
  ["Z9999999", 1],
  // The number of the passport itself: surely the same person's.
  ["same", 0],
] as const)("the guest's number is %s: %i passports still wait", async (typed, left) => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  const son = person(1);
  // The son's passport was read, and somebody took that back: it waits, with its number.
  await h.drop(trip, [passportPage(son)]);
  const [file] = await h.all("tripPassportFiles");
  await h.undo(file._id);
  await h.settle();
  expect(await h.waiting(trip)).toMatchObject([{ reason: { code: "undone" } }]);
  expect(await h.all("travellers")).toEqual([]);
  // The father has the very name of his son, and staff have only a word for his number so far.
  const travellerId = await h.traveller(trip, {
    fullName: `${son.given} ${son.surname}`,
    givenName: son.given,
    surname: son.surname,
  });
  await h.t.run((ctx) =>
    ctx.db.insert("passportDetails", {
      createdAt: Date.now(),
      createdBy: "synthetic",
      encryptedPayload: encryptPassportFields({ number: typed === "same" ? son.number : typed }),
      status: "Received",
      travellerId,
      updatedAt: Date.now(),
    })
  );
  await h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId });
  await h.settle();
  expect({ blobs: (await h.blobs()).length, waiting: (await h.waiting(trip)).length }).toEqual({
    blobs: left,
    waiting: left,
  });
});
