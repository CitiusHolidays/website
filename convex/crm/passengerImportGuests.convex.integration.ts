import { describe, expect, test } from "vitest";
import {
  CREATED,
  commitRows,
  type Guest,
  type Harness,
  importOne,
  installImportEncryptionKey,
  KNOWN_NUMBER,
  passportsOf,
  previewRows,
  previewThenImport,
  type SheetRow,
  setup,
  sheetRow,
  travellersOf,
  UPDATED,
} from "../../test-helpers/passengerImportHarness";
import { api, internal } from "../_generated/api";
import {
  decryptPassportDetails,
  encryptPassportFields,
  keyedHash as hash,
} from "../lib/encryption";
import { everyValueOf } from "./importSavedValues";
import { knownPassportFields, type PassportFields } from "./lib/passportFields";

installImportEncryptionKey();

describe("a row with no passport number", () => {
  test.each<[string, Guest, SheetRow]>([
    ["only a full name", { fullName: "PAT PENDING" }, sheetRow("PENDING", "PAT")],
    [
      "both names",
      { fullName: "Pat Pending", givenName: "Pat", surname: "Pending" },
      sheetRow("PENDING", "PAT"),
    ],
    [
      "both names, the other way round",
      { fullName: "PENDING PAT", givenName: "PENDING", surname: "PAT" },
      sheetRow("PENDING", "P A T"),
    ],
    [
      "names that agree where the full name does not",
      { fullName: "Pat P.", givenName: "Pat Jo", surname: "Pending" },
      sheetRow(" pending", "PAT  JO"),
    ],
  ])("updates the one guest stored with %s", async (_name, guest, row) => {
    const f = await setup(guest, { fullName: "Rohit Verma" });
    expect(await importOne(f, row)).toEqual(UPDATED);
    expect((await travellersOf(f)).map(({ _id }) => _id).sort()).toEqual([...f.ids].sort());
    expect(await importOne(f, row)).toEqual(UPDATED);
  });

  test("changes and adds nobody when two fit, and adds a guest when a name differs", async () => {
    const two = await setup({ fullName: "PAT PENDING" }, { fullName: "Pat  Pending" });
    const before = await travellersOf(two);
    expect(await importOne(two, sheetRow("PENDING", "PAT"))).toEqual({
      action: "refuse",
      created: 0,
      updated: 0,
    });
    expect(await travellersOf(two)).toEqual(before);
    const other = await setup({ fullName: "Pat P.", givenName: "PAT JO", surname: "PENDING" });
    expect(await importOne(other, sheetRow("PENDING", "PAT"))).toEqual(CREATED);
    const single = await setup({ fullName: "PAT PENDING" });
    expect(await importOne(single, sheetRow("PATPENDING", ""))).toEqual(CREATED);
  });

  test("keeps the stored passport and check, and marks nobody Received", async () => {
    const f = await setup(
      { fullName: "ASHA VERMA", givenName: "ASHA", number: KNOWN_NUMBER, surname: "VERMA" },
      { fullName: "PAT PENDING", givenName: "PAT", surname: "PENDING" }
    );
    const before = await passportsOf(f);
    expect(await importOne(f, sheetRow("VERMA", "ASHA"))).toEqual(UPDATED);
    expect(await importOne(f, sheetRow("PENDING", "PAT"))).toEqual(UPDATED);
    expect(await passportsOf(f)).toEqual(before);
    const [asha, pat] = await Promise.all(
      f.ids.map((id) => f.t.run((ctx) => ctx.db.get("travellers", id)))
    );
    expect(asha).toMatchObject({ hasPassportScan: true, passportCheckStatus: "verified" });
    expect(pat?.passportStatus).toBe("Pending");
  });
});

test("a row with another number than the guest's is a question when nothing else tells", async () => {
  const f = await setup({
    fullName: "ASHA VERMA",
    givenName: "ASHA",
    number: KNOWN_NUMBER,
    surname: "VERMA",
  });
  const row = sheetRow("VERMA", "ASHA", "Y7654321");
  expect(await importOne(f, row)).toMatchObject({ action: "refuse", created: 0 });
  // Another phone is another person.
  await f.t.run((ctx) => ctx.db.patch("travellers", f.ids[0], { contactNo: "9000000001" }));
  expect(await importOne(f, { ...row, contactNo: "9000000002" })).toEqual(CREATED);
});

describe("guests on one Job Card with the same full name", () => {
  const REASON =
    "Two or more guests on this Job Card have this name. Give the row the passport number saved for the right guest and import again, or change the guest on the Job Card.";
  const REFUSED = { action: "refuse", created: 0, updated: 0 };
  const annas = (...numbers: (string | undefined)[]) =>
    setup(
      ...numbers.map((number) => ({
        fullName: "ERIKSSON ANNA",
        givenName: "ANNA",
        number,
        surname: "ERIKSSON",
      }))
    );
  const anna = sheetRow("Eriksson", "Anna");
  /** A number that nobody on the Job Card has. */
  const annaWithNumber = sheetRow("Eriksson", "Anna", "X0000001");
  const contactOf = async (f: Harness) => (await travellersOf(f)).map(({ contactNo }) => contactNo);

  test("a row without a number changes neither and adds nobody, with a reason", async () => {
    const f = await annas(undefined, undefined);
    const before = await travellersOf(f);
    expect(await previewRows(f, [anna])).toEqual([
      { action: "refuse", id: anna.id, message: REASON, travellerId: null, travellerName: "" },
    ]);
    const refused = await commitRows(f, [{ ...anna, contactNo: "9000000011" }]);
    expect(refused).toMatchObject({ created: 0, failed: 1, updated: 0 });
    expect(refused.rowResults).toMatchObject([{ disposition: "failed", message: REASON }]);
    expect(await travellersOf(f)).toEqual(before);

    // Once one of them has another name, the very same sheet saves the row.
    await f.t.run((ctx) =>
      ctx.db.patch("travellers", f.ids[0], { fullName: "ERIKSSON ANNA M", givenName: "ANNA M" })
    );
    const saved = await commitRows(f, [{ ...anna, contactNo: "9000000011" }]);
    expect(saved).toMatchObject({ created: 0, failed: 0, updated: 1 });
    expect(await contactOf(f)).toEqual([undefined, "9000000011"]);
  });

  test.each([
    ["neither", undefined, undefined],
    ["one", KNOWN_NUMBER, undefined],
    ["each", KNOWN_NUMBER, "Y7654321"],
  ])(
    "a row whose number nobody has changes no guest when %s has a number",
    async (_case, ...numbers) => {
      const f = await annas(...numbers);
      const before = [await travellersOf(f), await passportsOf(f)];
      const rows = ["X0000001", "X0000002"].map((number, index) => ({
        ...sheetRow("Eriksson", "Anna", number),
        contactNo: `900000000${index}`,
        id: `Passport:${index}`,
        sourceRowNumber: index + 2,
      }));
      expect((await previewRows(f, rows)).map(({ action, message }) => [action, message])).toEqual([
        ["refuse", REASON],
        ["refuse", REASON],
      ]);
      const refused = await commitRows(f, rows);
      expect(refused).toMatchObject({ created: 0, failed: 2, updated: 0 });
      expect(refused.rowResults.map(({ message }) => message)).toEqual([REASON, REASON]);
      expect([await travellersOf(f), await passportsOf(f)]).toEqual(before);
    }
  );

  test("a row finds its guest by a number saved before numbers were hashed", async () => {
    const f = await annas(KNOWN_NUMBER, "Y7654321");
    await f.t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("passportDetails").collect()) {
        await ctx.db.patch("passportDetails", _id, { passportNumberHash: undefined });
      }
    });
    const row = { ...sheetRow("Eriksson", "Anna", "z123 4567"), contactNo: "9000000011" };
    expect(await previewRows(f, [row])).toMatchObject([
      { action: "update", travellerId: f.ids[0] },
    ]);
    expect(await commitRows(f, [row])).toMatchObject({ failed: 0, updated: 1 });
    expect(await contactOf(f)).toEqual(["9000000011", undefined]);
  });

  test("a row recognised by its number or its import key still updates its own guest", async () => {
    const f = await annas(KNOWN_NUMBER, "Y7654321");
    const rows = [KNOWN_NUMBER, "Y7654321"].map((number, index) => ({
      ...sheetRow("Eriksson", "Anna", number),
      contactNo: `900000000${index}`,
      id: `Passport:${index}`,
      sourceRowNumber: index + 2,
    }));
    expect((await previewRows(f, rows)).map(({ travellerId }) => travellerId)).toEqual(f.ids);
    expect(await commitRows(f, rows)).toMatchObject({ failed: 0, updated: 2 });
    expect(await contactOf(f)).toEqual(["9000000000", "9000000001"]);

    // The import above gave each guest its row's import key.
    const byKey = rows.map((row, index) => ({
      ...row,
      contactNo: `910000000${index}`,
      passport: { ...row.passport, number: "" },
    }));
    expect((await previewRows(f, byKey)).map(({ travellerId }) => travellerId)).toEqual(f.ids);
    expect(await commitRows(f, byKey)).toMatchObject({ failed: 0, updated: 2 });
    expect(await contactOf(f)).toEqual(["9100000000", "9100000001"]);
  });

  test.each([
    ["no number", anna],
    ["a number nobody has", annaWithNumber],
  ])(
    "a guest the same sheet adds or renames counts too, for a row with %s",
    async (_case, last) => {
      const f = await annas(undefined);
      const second = { ...sheetRow("Eriksson", "Anna", "Y7654321"), id: "Passport:new" };
      // The number belongs to the guest stored under another name, whom this row renames.
      await f.t.run(async (ctx) => {
        const [stored] = await ctx.db.query("travellers").collect();
        if (!stored) {
          throw new Error("expected a guest");
        }
        const { _creationTime, _id, ...fields } = stored;
        await ctx.db.insert("travellers", {
          ...fields,
          fullName: "ERIKSSON MARIA",
          importedValues: await everyValueOf({ ...stored, fullName: "ERIKSSON MARIA" }),
          importKey: hash(second.importKey),
        });
      });
      const result = await commitRows(f, [second, { ...last, sourceRowNumber: 3 }]);
      expect(result).toMatchObject({ created: 0, failed: 1, updated: 1 });
      expect(result.rowResults).toMatchObject([
        { disposition: "updated" },
        { disposition: "failed", message: REASON },
      ]);
      expect((await travellersOf(f)).map(({ fullName }) => fullName)).toEqual([
        expect.stringMatching(/^eriksson anna$/i),
        "Eriksson Anna",
      ]);
    }
  );

  test("the preview and the import tell the same story", async () => {
    expect(await importOne(await annas(undefined, undefined), anna)).toEqual(REFUSED);
    expect(await importOne(await annas(undefined, undefined), annaWithNumber)).toEqual(REFUSED);
    expect(await importOne(await annas(undefined), annaWithNumber)).toEqual(UPDATED);
    expect(await importOne(await annas(undefined), anna)).toEqual(UPDATED);
  });
});

describe("a row with a passport number", () => {
  const spaced = "Z123 4567";
  test.each([
    ["the sheet has a space in it", KNOWN_NUMBER, spaced],
    ["both have the same space", spaced, spaced],
    ["only the stored number has a space", spaced, KNOWN_NUMBER],
    ["only the letter case differs", KNOWN_NUMBER, KNOWN_NUMBER.toLowerCase()],
  ])("finds its guest when %s", async (_case, storedNumber, number) => {
    // As the CRM hashed a number before: with its spaces.
    const f = await setup({
      check: { passportNumberHash: hash(storedNumber) },
      fullName: "Someone Else",
      number: storedNumber,
    });
    expect(await importOne(f, sheetRow("VERMA", "ASHA", number))).toEqual(UPDATED);
    const [record] = await passportsOf(f);
    expect(record).toMatchObject({ lastFour: "4567", passportNumberHash: hash(KNOWN_NUMBER) });
  });
});

describe("the saved passport details of the guest a row updates", () => {
  const DETAILS = {
    dateOfBirth: "1990-01-01",
    expiryDate: "2033-01-01",
    issueDate: "2023-01-02",
    nationality: "IND",
    placeOfBirth: "UTOPIA NAGAR",
    placeOfIssue: "SPECIMEN PUR",
    sex: "F",
  };
  const SAVED = { ...DETAILS, number: KNOWN_NUMBER };
  const UNCHECKED: Guest["check"] = {
    checkedAt: undefined,
    checkedBy: undefined,
    checkStatus: undefined,
    checkWarnings: ["number_unconfirmed"],
    driveFileId: "file-synthetic",
  };

  const asha = (check?: Guest["check"]) =>
    setup({
      check,
      details: DETAILS,
      fullName: "ASHA VERMA",
      givenName: "ASHA",
      number: KNOWN_NUMBER,
      surname: "VERMA",
    });
  /** Asha's row with only these passport columns filled in. */
  const rowWith = (passport: PassportFields) => {
    const row = sheetRow("VERMA", "ASHA", passport.number);
    return { ...row, passport: { ...row.passport, ...passport } };
  };

  /** The stored record and its opened fields. */
  async function stored(f: Harness) {
    const [record] = await passportsOf(f);
    if (!record) {
      throw new Error("expected a stored passport");
    }
    return {
      fields: knownPassportFields({ ...decryptPassportDetails(record.encryptedPayload) }),
      record,
    };
  }

  /** Imports the row and expects the preview and the result to say the same about it. */
  async function importAndTell(f: Harness, row: SheetRow) {
    const { previewed, rowResults } = await previewThenImport(f, row);
    expect(rowResults).toHaveLength(1);
    expect(rowResults[0]?.disposition).toBe("updated");
    expect(previewed?.message).toBe(rowResults[0]?.message);
    for (const value of [...Object.values(SAVED), ...Object.values(row.passport)]) {
      if (value && value.length > 1) {
        expect(previewed?.message ?? "").not.toContain(value);
      }
    }
    return previewed?.message;
  }

  test.each([
    ["no number", { dateOfBirth: "1990-01-10", nationality: "UNKNOWN" }],
    ["the same number", { dateOfBirth: "1990-01-10", number: KNOWN_NUMBER.toLowerCase() }],
  ])("stay verified when a row with %s differs from them", async (_case, passport) => {
    const f = await asha();
    const before = await stored(f);
    expect(await importAndTell(f, rowWith(passport))).toBe(
      "The verified passport details stay as they are. This row has a different date of birth."
    );
    expect(await stored(f)).toEqual(before);
    const [traveller] = await travellersOf(f);
    expect(traveller).toMatchObject({ hasPassportScan: true, passportCheckStatus: "verified" });
  });

  test.each([
    ["waiting for a check", UNCHECKED],
    [
      "sent back for a correction",
      { ...UNCHECKED, checkReason: "other" as const, checkStatus: "correction_required" as const },
    ],
  ])("%s, take the fields the row carries and keep the others", async (_case, check) => {
    const f = await asha(check);
    const before = await stored(f);
    expect(
      await importAndTell(f, rowWith({ dateOfBirth: "1990-01-10", expiryDate: "2034-01-01" }))
    ).toBe(
      "This row changes the saved date of birth and expiry date. The passport then needs a staff check."
    );
    const after = await stored(f);
    expect(after.fields).toEqual({
      ...SAVED,
      dateOfBirth: "1990-01-10",
      expiryDate: "2034-01-01",
    });
    expect(after.record).toMatchObject({
      checkWarnings: ["number_unconfirmed"],
      driveFileId: "file-synthetic",
      expiryDate: "2034-01-01",
      lastFour: KNOWN_NUMBER.slice(-4),
      passportNumberHash: hash(KNOWN_NUMBER),
      storageId: before.record.storageId,
    });
    expect(after.record.checkStatus).toBeUndefined();
    expect(after.record.checkReason).toBeUndefined();
    expect(after.record.checkRevision).toBeGreaterThan(before.record.checkRevision ?? 0);
    const [traveller] = await travellersOf(f);
    expect(traveller).toMatchObject({
      passportCheckStatus: "pending",
      passportExpiryDate: "2034-01-01",
    });
  });

  test("give way to another passport number, and leave no old expiry date behind", async () => {
    const f = await asha();
    // The row is this guest's by its import key, and brings a new passport.
    const [guest] = f.ids;
    const row = rowWith({ dateOfBirth: "1990-01-01", number: "Y7654321" });
    await f.t.run((ctx) => ctx.db.patch("travellers", guest, { importKey: hash(row.importKey) }));
    expect(await importAndTell(f, row)).toBe(
      "This row has another passport number, so its details replace the saved ones. The passport then needs a staff check."
    );
    const { fields, record } = await stored(f);
    expect(fields).toEqual({ dateOfBirth: "1990-01-01", number: "Y7654321" });
    expect(record).toMatchObject({ lastFour: "4321", passportNumberHash: hash("Y7654321") });
    expect(record.expiryDate).toBeUndefined();
    expect(record.checkStatus).toBeUndefined();
    const [traveller] = await travellersOf(f);
    expect(traveller).toMatchObject({ passportCheckStatus: "pending" });
    expect(traveller?.passportExpiryDate).toBeUndefined();
  });

  describe("when the row also changes the name", () => {
    const CHECK_AGAIN =
      "This row changes the guest's name, surname or given names, so staff must check the passport again.";
    const { dateOfBirth, expiryDate, issueDate, nationality, number } = SAVED;
    const REPEATED = { dateOfBirth, expiryDate, issueDate, nationality, number };
    const renamed = (passport: PassportFields) => ({
      ...rowWith(passport),
      fullName: "VERMA ASHA KIRAN",
      givenName: "ASHA KIRAN",
    });

    test.each<[string, PassportFields, string]>([
      ["repeats the details", REPEATED, CHECK_AGAIN],
      ["brings only the number", { number: KNOWN_NUMBER }, CHECK_AGAIN],
      [
        "has another birth date",
        { dateOfBirth: "1990-01-10", number: KNOWN_NUMBER },
        `The verified passport details stay as they are. This row has a different date of birth. ${CHECK_AGAIN}`,
      ],
    ])("say that a verified passport needs a new check, for a row that %s", async (...args) => {
      const [, passport, message] = args;
      const f = await asha();
      const before = await stored(f);
      expect(await importAndTell(f, renamed(passport))).toBe(message);
      const after = await stored(f);
      expect(after.fields).toEqual(before.fields);
      expect(after.record.checkStatus).toBeUndefined();
      expect((await travellersOf(f))[0]).toMatchObject({
        fullName: "VERMA ASHA KIRAN",
        passportCheckStatus: "pending",
      });
    });

    test("say nothing of it when nobody had verified the passport", async () => {
      expect(await importAndTell(await asha(UNCHECKED), renamed(REPEATED))).toBeUndefined();
    });
  });

  test("say nothing when the row repeats them", async () => {
    const f = await asha();
    const before = await stored(f);
    expect(
      await importAndTell(f, rowWith({ dateOfBirth: DETAILS.dateOfBirth, nationality: "Indian" }))
    ).toBeUndefined();
    expect(await stored(f)).toEqual(before);
  });

  test("stay when they cannot be opened, and the row says so", async () => {
    const f = await asha({ encryptedPayload: "not:a:payload" });
    const before = await passportsOf(f);
    expect(await importAndTell(f, rowWith({ dateOfBirth: "1990-01-10" }))).toBe(
      "The saved passport details cannot be opened, so this row's were not added. Open the passport check and enter them there."
    );
    expect(await passportsOf(f)).toEqual(before);
  });

  test("take a merge only of what is stored now, and write nothing before it", async () => {
    const f = await asha(UNCHECKED);
    const [before, access] = [
      await f.t.run((ctx) =>
        Promise.all([
          ctx.db.query("passportDetails").collect(),
          ctx.db.query("travellers").collect(),
        ])
      ),
      await f.ops.query(api.crm.staff.getMyPortalAccess, {}),
    ];
    if (!access) {
      throw new Error("expected access");
    }
    const { importKind, passport: _passport, ...row } = sheetRow("VERMA", "ASHA");
    const commit = (merged: { mergedPassportPayload?: string } = {}) =>
      f.t.mutation(internal.crm.imports.commitPassengerImportRow, {
        access,
        expectedTravellerId: f.ids[0],
        jobCardId: f.jobCardId,
        ...merged,
        row: {
          ...row,
          encryptedPassportPayload: encryptPassportFields({ sex: "X" }),
          importKind,
        },
      });
    const mergedWith = (fields: PassportFields) => ({
      mergedPassportPayload: encryptPassportFields(fields),
    });
    const asked = { mergePassportWith: before[0][0]?.encryptedPayload };
    expect(await commit()).toEqual(asked);
    // Merged with details that somebody has changed since.
    expect(await commit(mergedWith({ ...SAVED, placeOfIssue: "ELSEWHERE", sex: "X" }))).toEqual(
      asked
    );
    expect(
      await f.t.run((ctx) =>
        Promise.all([
          ctx.db.query("passportDetails").collect(),
          ctx.db.query("travellers").collect(),
        ])
      )
    ).toEqual(before);
    expect(await commit(mergedWith({ ...SAVED, sex: "X" }))).toMatchObject({ updated: 1 });
    expect((await stored(f)).fields).toEqual({ ...SAVED, sex: "X" });
  });

  test("keep what two rows of one sheet each bring", async () => {
    const f = await asha(UNCHECKED);
    // Without the number, two rows with one name are two people.
    const rows = [
      rowWith({ dateOfBirth: "1990-01-10", number: KNOWN_NUMBER }),
      rowWith({ issueDate: "2023-02-02", number: KNOWN_NUMBER }),
    ];
    await commitRows(
      f,
      rows.map((row, index) => ({
        ...row,
        id: `Passport:${index}`,
        importKey: `${row.importKey}${index}`,
        sourceRowNumber: index + 2,
      }))
    );
    expect((await stored(f)).fields).toEqual({
      ...SAVED,
      dateOfBirth: "1990-01-10",
      issueDate: "2023-02-02",
    });
  });
});
