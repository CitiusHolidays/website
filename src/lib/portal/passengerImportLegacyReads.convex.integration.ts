import { describe, expect, test, vi } from "vitest";
import { encryptPassportFields, keyedHash as hash } from "../../../convex/lib/encryption";
import {
  commitRows,
  type Guest,
  type Harness,
  installImportEncryptionKey,
  passportsOf,
  previewRows,
  setup,
  sheetRow,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";

installImportEncryptionKey();

const NUMBER = "X0000001";
const OTHER_NUMBER = "Y7654321";
const BOB = {
  fullName: "OTHER BOB",
  givenName: "BOB",
  number: NUMBER,
  surname: "OTHER",
};
const LEGACY_GUESTS: Guest[] = [
  { fullName: "LEGACY ONE", givenName: "ONE", surname: "LEGACY" },
  { fullName: "LEGACY TWO", givenName: "TWO", surname: "LEGACY" },
  { fullName: "LEGACY THREE", givenName: "THREE", surname: "LEGACY" },
];

function spyOnDecrypts() {
  const original = crypto.subtle.decrypt.bind(crypto.subtle);
  let calls = 0;
  const spy = vi
    .spyOn(crypto.subtle, "decrypt")
    .mockImplementation(async (algorithm, key, data) => {
      calls += 1;
      return await original(algorithm, key, data);
    });
  return {
    calls: () => calls,
    restore: () => spy.mockRestore(),
  };
}

async function seedLegacyPassports(f: Harness, legacyIds: Harness["ids"]) {
  const [first, second, third] = legacyIds;
  if (!(first && second && third)) {
    throw new Error("expected three legacy guests");
  }
  await f.t.run(async (ctx) => {
    const encoded = encryptPassportFields({ number: OTHER_NUMBER });
    const records = [
      { travellerId: first },
      { lastFour: "0001", travellerId: second },
      { lastFour: "0001", passportNumberHash: hash(OTHER_NUMBER), travellerId: third },
    ];
    await Promise.all(
      records.map((record) =>
        ctx.db.insert("passportDetails", {
          createdAt: Date.now(),
          createdBy: "synthetic-ops",
          encryptedPayload: encoded,
          status: "Received",
          updatedAt: Date.now(),
          ...record,
        })
      )
    );
  });
}

describe("known same-name holder stops legacy payload reads", () => {
  test("a canonical exact holder needs no legacy payload opens", async () => {
    const f = await setup(BOB, ...LEGACY_GUESTS);
    const [bobId, ...legacyIds] = f.ids;
    await seedLegacyPassports(f, legacyIds);
    const row = sheetRow("OTHER", "BOB", NUMBER);

    const decrypts = spyOnDecrypts();
    try {
      const preview = await previewRows(f, [row]);
      expect(preview).toMatchObject([{ action: "update", travellerId: bobId }]);
      // Only the incoming row payload and the canonical saved payload are opened.
      expect(decrypts.calls()).toBe(2);
    } finally {
      decrypts.restore();
    }

    const result = await commitRows(f, [row]);
    expect(result).toMatchObject({ created: 0, failed: 0, updated: 1 });
    expect(await travellersOf(f)).toHaveLength(4);
  });

  test("still recovers a same-name holder whose record has no stored hash", async () => {
    const f = await setup(BOB, {
      fullName: "ERIKSSON ANNA",
      givenName: "ANNA",
      surname: "ERIKSSON",
    });
    const [bobId, annaId] = f.ids;
    if (!(bobId && annaId)) {
      throw new Error("expected Bob and Anna");
    }
    await f.t.run(async (ctx) => {
      await ctx.db.insert("passportDetails", {
        createdAt: Date.now(),
        createdBy: "synthetic-ops",
        encryptedPayload: encryptPassportFields({ number: NUMBER }),
        status: "Received",
        travellerId: annaId,
        updatedAt: Date.now(),
      });
    });
    const bobBefore = (await travellersOf(f)).find(({ _id }) => _id === bobId);
    const bobDetailsBefore = (await passportsOf(f)).filter(
      (details) => details.travellerId === bobId
    );
    expect(bobDetailsBefore).toHaveLength(1);
    const row = sheetRow("ERIKSSON", "ANNA", NUMBER);

    const decrypts = spyOnDecrypts();
    try {
      const preview = await previewRows(f, [row]);
      expect(preview).toMatchObject([{ action: "update", travellerId: annaId }]);
      // Beyond the two plan reads, legacy candidate payloads are opened to recover Anna.
      expect(decrypts.calls()).toBeGreaterThan(2);
    } finally {
      decrypts.restore();
    }

    const result = await commitRows(f, [row]);
    expect(result).toMatchObject({ created: 0, failed: 0, updated: 1 });
    const guests = await travellersOf(f);
    expect(guests.find(({ _id }) => _id === bobId)).toEqual(bobBefore);
    expect((await passportsOf(f)).filter((details) => details.travellerId === bobId)).toEqual(
      bobDetailsBefore
    );
    expect(
      (await passportsOf(f)).filter((details) => details.travellerId === annaId)
    ).toMatchObject([{ lastFour: "0001", passportNumberHash: hash(NUMBER) }]);
  });
});

test("finds a number among more old records than one query opens", async () => {
  const f = await setup();
  const GUESTS = 1200;
  const numberOf = (at: number) => `L${1_000_000 + at}`;
  await f.t.run(async (ctx) => {
    await Promise.all(
      Array.from({ length: GUESTS }, async (_, at) => {
        const travellerId = await ctx.db.insert("travellers", {
          callingStatus: "Pending",
          createdAt: 0,
          createdBy: "synthetic-ops",
          foodPreference: "Veg",
          fullName: `OLD GUEST${at}`,
          guestType: "Client",
          jobCardId: f.jobCardId,
          passportStatus: "Received",
          paymentType: "Company Paid",
          roomType: "Twin",
          ticketStatus: "Pending Issue",
          updatedAt: 0,
          visaRequired: false,
          visaStatus: "Not Required",
        });
        // No hash beside it, as in records from before numbers were hashed.
        await ctx.db.insert("passportDetails", {
          createdAt: 0,
          createdBy: "synthetic-ops",
          encryptedPayload: encryptPassportFields({ number: numberOf(at) }),
          status: "Received",
          travellerId,
          updatedAt: 0,
        });
      })
    );
  });
  const last = (await travellersOf(f)).find(
    ({ fullName }) => fullName === `OLD GUEST${GUESTS - 1}`
  );
  const row = sheetRow("RENAMED", "PERSON", numberOf(GUESTS - 1));
  expect(await previewRows(f, [row])).toMatchObject([{ action: "update", travellerId: last?._id }]);
}, 60_000);
