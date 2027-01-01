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
  more: { cancellation?: boolean } = {}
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
    cancellation?: boolean;
    name?: Pick<MadeUpPassport, "given" | "surname">;
  } = {}
) {
  const { birth, cancellation, name } = guest;
  const travellerId = await addGuest(h, trip, name, { cancellation });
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

type Other = { cancellation?: boolean; name: Pick<MadeUpPassport, "given" | "surname"> } | null;
const OTHERS: [who: string, other: Other, hasNumber: boolean][] = [
  ["nobody else", null, false],
  ["another name with the same number", { name: person(4) }, true],
  [
    "the same name in another spelling",
    {
      name: {
        given: renewed.given.toLowerCase(),
        surname: `${renewed.surname}-${renewed.surname}`,
      },
    },
    false,
  ],
  ["the same name, not travelling", { cancellation: true, name: father }, false],
];

describe.each(OTHERS)(
  "a poor scan of a guest's own, on the trip too: %s",
  (_who, other, hasNumber) => {
    test.each(["the guest", "the passport alone"])("deleting %s", async (what) => {
      const h = await tripHarness();
      const trip = await h.jobCard();
      await h.drop(trip, [lastDigitOff(renewed)]);
      const [{ id }] = await h.waiting(trip);
      const number = await numberRead(h, id);
      const own = await addWithNumber(h, trip, number);
      if (other) {
        await addWithNumber(h, trip, hasNumber ? number : "Z4000009", other);
      }
      await (what === "the guest"
        ? remove(h, own)
        : h
            .as("operations")
            .mutation(internal.crm.passport.deletePassportMetadata, { travellerId: own }));
      // Nobody else could own it, so it goes along. Else staff find it waiting, as before.
      expect(Boolean(await fileOf(h, id))).toBe(other !== null);
      expect(await h.waiting(trip)).toHaveLength(other ? 1 : 0);
    });
  }
);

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
