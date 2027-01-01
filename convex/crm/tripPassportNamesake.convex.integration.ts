import { afterEach, describe, expect, test, vi } from "vitest";
import {
  endHarness,
  type MadeUpPassport,
  passportPage,
  person,
  smudgedPage,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { encryptPassportFields, keyedHash } from "../lib/encryption";
import { readPassportPayload } from "./passportDetailsWrite";

/**
 * A father and a son of one name are on a trip, and the number of the father's new passport was typed on
 * the son. Whatever staff did with the father's waiting passport, deleting the son leaves it.
 */

afterEach(endHarness);

const father = { ...person(30), number: "Z3000001" };
const renewed = { ...father, number: "Z3000002" };

/** Every letter is read right; only the last check digit does not add up. */
function lastDigitOff(passport: MadeUpPassport) {
  const page = passportPage(passport);
  return page.slice(0, -1) + String((Number(page.slice(-1)) + 1) % 10);
}
const SCANS = { clear: passportPage, "last digit off": lastDigitOff, smudged: smudgedPage };

const addGuest = (
  h: TripHarness,
  trip: Id<"jobCards">,
  name: Pick<MadeUpPassport, "given" | "surname"> = father,
  more: { isMinor?: boolean } = {}
) =>
  h.traveller(trip, {
    fullName: `${name.given} ${name.surname}`,
    givenName: name.given,
    surname: name.surname,
    ...more,
  });

const typeNumber = (
  h: TripHarness,
  travellerId: Id<"travellers">,
  number: string,
  birth?: string
) =>
  h.t.run((ctx) =>
    ctx.db.insert("passportDetails", {
      createdAt: Date.now(),
      createdBy: "synthetic",
      encryptedPayload: encryptPassportFields({ dateOfBirth: birth, number }),
      lastFour: number.slice(-4),
      passportNumberHash: keyedHash(number),
      status: "Received",
      travellerId,
      updatedAt: Date.now(),
    })
  );

/** One more guest who has this number by hand. */
async function addWithNumber(
  h: TripHarness,
  trip: Id<"jobCards">,
  number: string,
  guest: {
    birth?: string;
    isMinor?: boolean;
    name?: Pick<MadeUpPassport, "given" | "surname">;
  } = {}
) {
  const { birth, isMinor, name } = guest;
  const travellerId = await addGuest(h, trip, name, { isMinor });
  await typeNumber(h, travellerId, number, birth);
  return travellerId;
}

const remove = (h: TripHarness, travellerId: Id<"travellers">) =>
  h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId });

const fileOf = async (h: TripHarness, id: string) =>
  (await h.all("tripPassportFiles")).find((file) => file._id === id);

/** The number that was read, which a smudged page has otherwise than printed. */
async function numberRead(h: TripHarness, id: string) {
  const payload = (await fileOf(h, id))?.detailsCiphertext;
  const fields = payload ? await h.t.run(() => readPassportPayload(payload)) : null;
  return fields?.number ?? renewed.number;
}

/** Saves the waiting passport as somebody new, with its right number, and takes that back. */
async function saveAndTakeBack(h: TripHarness, id: string) {
  const open = await h.as("operations").mutation(api.crm.tripPassports.openWaiting, { fileId: id });
  await h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
    fields: { ...open.fields, number: renewed.number },
    fileId: id,
    givenNames: open.givenNames,
    revision: open.revision,
    surname: open.surname,
    target: { kind: "new" },
  });
  await h.undo(id);
}

const PRESSES = {
  "left waiting": () => Promise.resolve(),
  "saved and back": saveAndTakeBack,
  "taken off": async (h, id) => {
    await h.markNotPassport(id);
  },
  "taken off and back": async (h, id) => {
    await h.markNotPassport(id);
    await h.undo(id);
  },
} satisfies Record<string, (h: TripHarness, id: string) => Promise<void>>;

describe.each(Object.entries(SCANS))("the new passport, scan %s", (_scan, page) => {
  const rows = Object.entries(PRESSES).flatMap(([name, press]) =>
    [undefined, renewed.birth].map((birth) => ({ birth, name, press }))
  );
  test.each(rows)("$name, son with a birth date: $birth", async ({ birth, press }) => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(father)]);
    await h.drop(trip, [page(renewed)]);
    const [{ id }] = await h.waiting(trip);
    const son = await addWithNumber(h, trip, await numberRead(h, id), { birth });
    await press(h, id);
    await remove(h, son);
    expect((await fileOf(h, id))?.storageId).toBeDefined();
  });
});

test("it went onto the son by itself, staff took it back, and the son got its number by hand", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  const son = await addGuest(h, trip);
  await h.drop(trip, [passportPage(renewed)]);
  const [file] = await h.all("tripPassportFiles");
  expect(file.travellerId).toBe(son);
  await h.undo(file._id);
  await typeNumber(h, son, renewed.number);
  await remove(h, son);
  expect((await fileOf(h, file._id))?.storageId).toBeDefined();
});

test.each(["the guest", "the passport alone"])(
  "a guest's own poor scan stays too when %s goes, and staff take it off",
  async (what) => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [lastDigitOff(renewed)]);
    const [{ id }] = await h.waiting(trip);
    const own = await addWithNumber(h, trip, await numberRead(h, id));
    await (what === "the guest"
      ? remove(h, own)
      : h
          .as("operations")
          .mutation(internal.crm.passport.deletePassportMetadata, { travellerId: own }));
    // It names nobody who is gone, and both ways off the trip work.
    const [left] = await h.waiting(trip);
    expect(left).toMatchObject({ candidates: [], id });
    await h.markNotPassport(id);
    await h.undo(id);
    const file = await fileOf(h, id);
    await h.as("operations").mutation(api.crm.tripPassports.notForThisTrip, {
      fileId: id,
      revision: file?.revision ?? 0,
    });
    expect(await h.all("tripPassportFiles")).toEqual([]);
  }
);

test.each([false, true])("the father is not on the list yet, son a child: %s", async (isMinor) => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  await h.drop(trip, [lastDigitOff(renewed)]);
  const [{ id }] = await h.waiting(trip);
  const son = await addWithNumber(h, trip, await numberRead(h, id), { isMinor });
  await remove(h, son);
  expect((await fileOf(h, id))?.storageId).toBeDefined();
});

test.each(["in one press", "father first", "son first"])("both are deleted, %s", async (how) => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  await h.drop(trip, [passportPage(father)]);
  const [dad] = await h.all("travellers");
  await h.drop(trip, [lastDigitOff(renewed)]);
  const [{ id }] = await h.waiting(trip);
  const son = await addWithNumber(h, trip, await numberRead(h, id));
  const both = how === "son first" ? [son, dad._id] : [dad._id, son];
  if (how === "in one press") {
    await h.as("ops-head").mutation(api.crm.travellers.removeMany, { travellerIds: both });
  } else {
    await remove(h, both[0]);
    await remove(h, both[1]);
  }
  await h.settle();
  // His old passport was on him and went with him. The new one waits.
  expect((await h.all("tripPassportFiles")).map(({ _id }) => _id)).toEqual([id]);
});

test("what stayed for staff goes with the trip, 90 days after it", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  await h.drop(trip, [passportPage(father)]);
  await h.drop(trip, [lastDigitOff(renewed)]);
  const [{ id }] = await h.waiting(trip);
  await remove(h, await addWithNumber(h, trip, await numberRead(h, id)));
  await h.t.run((ctx) =>
    ctx.db.patch("jobCards", trip, { travelEndDate: "2028-02-12", travelStartDate: "2028-02-01" })
  );
  vi.setSystemTime(Date.parse("2028-05-20T01:00:00Z"));
  await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  await h.settle();
  expect(await h.all("tripPassportFiles")).toEqual([]);
  expect(await h.blobs()).toEqual([]);
});
