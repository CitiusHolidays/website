import { fromAny } from "@total-typescript/shoehorn";
import { describe, expect, test } from "vitest";
import {
  PASSENGER_EXPORT_KINDS,
  type PassengerExportKind,
} from "../../src/lib/portal/passengerExportContract";
import {
  addGuests,
  exportSheet,
  type Guest,
  ISSUER,
  installExportEnvironment,
  NOW,
  newCommandId,
  OTHER_STAFF,
  runWorker,
  SPECIMEN,
  setCheck,
  setup,
  sheetOf,
  startExport,
} from "../../test-helpers/passengerExportHarness";
import { api } from "../_generated/api";

installExportEnvironment();

const PASSPORT_HEADERS = {
  passenger: ["Passport no ", "Date of Birth", "Passport Issus date", "Passport Exp"],
  passport: [
    "Passport Number",
    "Passport Issue date",
    "Passport expiry date",
    "PP Valid for Travel Yes /No",
    "Date of Birth As per passport",
    "Place of Issue",
  ],
  rooming: [
    "Passport Number",
    "Passport Issue date",
    "Passport expiry date",
    "Date of Birth As per passport",
    "Place of Issue",
  ],
  traveller: [
    "Passport Number",
    "Passport Issue date",
    "Passport expiry date",
    "Date of Birth As per passport",
    "Place of Issue",
  ],
  visa: [
    "Passport Number",
    "Passport Issue date",
    "Passport expiry date",
    "PP Valid for Travel Yes /No",
    "Date of Birth As per passport",
    "Place of Issue",
  ],
} satisfies Partial<Record<PassengerExportKind, string[]>>;
// SAFETY: `PASSPORT_HEADERS` is a literal object, so Object.keys lists exactly its kinds.
const PASSPORT_KINDS = Object.keys(PASSPORT_HEADERS) as (keyof typeof PASSPORT_HEADERS)[];

describe("verified passports only", () => {
  const GUESTS = {
    "ERIKSSON ANNA MARIA": { checkStatus: "verified", fields: SPECIMEN, scan: true },
    "PENDING PAT": { fields: { ...SPECIMEN, number: "L898902C4" }, scan: true },
    "WRONG WILL": {
      checkReason: "scan_unclear",
      checkStatus: "correction_required",
      fields: { ...SPECIMEN, number: "L898902C5" },
      scan: true,
    },
  } satisfies Record<string, Guest>;

  for (const exportKind of PASSPORT_KINDS) {
    test(`the ${exportKind} sheet keeps every guest and blanks the unverified passports`, async () => {
      const f = await setup();
      await addGuests(f, GUESTS);
      const filled = (row: Record<string, string>) =>
        PASSPORT_HEADERS[exportKind].map((header) => row[header] !== "");

      const verified = await exportSheet(f, exportKind);
      expect(verified.rows.map((row) => row.SURNAME)).toEqual(["ERIKSSON", "PENDING", "WRONG"]);
      expect(filled(verified.rows[0])).not.toContain(false);
      expect(filled(verified.rows[1])).not.toContain(true);
      expect(filled(verified.rows[2])).not.toContain(true);
      expect(verified.operation).toMatchObject({ rowsProcessed: 3, verifiedPassportsOnly: true });

      const all = await exportSheet(f, exportKind, { verifiedPassportsOnly: false });
      expect(all.operation).toMatchObject({ rowsProcessed: 3, verifiedPassportsOnly: false });
      expect(all.headers).toEqual(verified.headers);
      for (const row of all.rows) {
        expect(filled(row)).not.toContain(false);
      }
    });
  }

  test("the place of issue is printed where the details hold it, and left blank otherwise", async () => {
    const f = await setup();
    await addGuests(f, {
      "ERIKSSON ANNA MARIA": { checkStatus: "verified", fields: SPECIMEN },
      "IMPORTED IDA": { fields: { ...SPECIMEN, placeOfIssue: undefined } },
    });
    const sheet = await exportSheet(f, "passport", { verifiedPassportsOnly: false });
    expect(sheet.rows.map((row) => row["Place of Issue"])).toEqual(["ZENITH CITY", ""]);
  });

  test("an export stored before the choice existed still carries every guest's details", async () => {
    const f = await setup();
    await addGuests(f, GUESTS);
    const { operationId } = await startExport(f, "passport");
    await f.t.run((ctx) =>
      ctx.db.patch("passengerExportOperations", operationId, { verifiedPassportsOnly: undefined })
    );
    await runWorker(f);
    const sheet = await sheetOf(f, operationId);
    expect(sheet.rows.map((row) => row["Passport Number"])).toEqual([
      "L898902C3",
      "L898902C4",
      "L898902C5",
    ]);
    const [listed] = await f.ops.query(api.crm.imports.listMyPassengerExportOperations, {
      referenceNow: Date.now(),
    });
    expect(listed.verifiedPassportsOnly).toBe(false);
  });

  test("a check that changes mid-export is decided when that guest's details are read", async () => {
    const f = await setup();
    const guests: Record<string, Guest> = {};
    for (let index = 0; index < 101; index += 1) {
      guests[`GUEST${String(index).padStart(3, "0")} SYNTHETIC`] = {
        checkStatus: index === 0 ? undefined : "verified",
        fields: { ...SPECIMEN, number: `L8989${String(index).padStart(3, "0")}` },
      };
    }
    // Starting reads no guest: the worker does, below.
    const [ids, { operationId }] = await Promise.all([
      addGuests(f, guests),
      startExport(f, "passport"),
    ]);
    // The first page is stored; the last guest is still to be read.
    await runWorker(f, async () => {
      await setCheck(f, ids["GUEST000 SYNTHETIC"], "verified");
      await setCheck(f, ids["GUEST100 SYNTHETIC"], undefined);
    });
    const { rows } = await sheetOf(f, operationId);
    expect(rows).toHaveLength(101);
    expect(rows.filter((row) => row["Passport Number"] === "").map((row) => row.SURNAME)).toEqual([
      "GUEST000",
      "GUEST100",
    ]);
  });
});

test("the activity entry says whether unverified details could be in the file", async () => {
  const f = await setup();
  await addGuests(f, { "PENDING PAT": { fields: SPECIMEN, scan: true } });
  await exportSheet(f, "insurance");
  await exportSheet(f, "insurance", { verifiedPassportsOnly: false });
  await exportSheet(f, "exceptions");
  const { operationId } = await startExport(f, "passport");
  // An export stored before the choice existed carries every guest's details.
  await f.t.run((ctx) =>
    ctx.db.patch("passengerExportOperations", operationId, { verifiedPassportsOnly: undefined })
  );
  await runWorker(f);
  const entries = await f.t.run((ctx) => ctx.db.query("activityLogs").collect());
  expect(entries.map((entry) => entry.message)).toEqual([
    "1 insurance rows exported for JC-SHEETS, verified passport details only",
    "1 insurance rows exported for JC-SHEETS, including any unverified passport details",
    "1 passport exceptions exported for JC-SHEETS",
    "1 passport rows exported for JC-SHEETS, including any unverified passport details",
  ]);
});

describe("a retried export", () => {
  // The last guest is alone on the second page, so the first page is stored when the worker stops.
  const GROUP = Object.fromEntries(
    Array.from({ length: 101 }, (_, index): [string, Guest] => [
      `GUEST${String(index).padStart(3, "0")} SYNTHETIC`,
      {
        checkStatus: "verified",
        fields: { ...SPECIMEN, number: `L8989${String(index).padStart(3, "0")}` },
        scan: true,
      },
    ])
  );
  // An export stored before the choice existed is retried as the full file it was.
  const RUNS = [
    ...PASSENGER_EXPORT_KINDS.map((exportKind) => ({
      exportKind,
      stored: exportKind === "exceptions" ? undefined : true,
    })),
    { exportKind: "passport", stored: undefined },
  ] as const;

  test.each(RUNS)(
    "reads the $exportKind sheet's guests again (verified only: $stored)",
    async ({ exportKind, stored }) => {
      const f = await setup();
      const ids = await addGuests(f, GROUP);
      const commandId = newCommandId();
      const { jobCardId } = f;
      const start = () =>
        f.ops.action(api.crm.importActions.startPassengerExport, {
          commandId,
          exportKind,
          jobCardId,
        });
      const { operationId } = await start();
      await f.t.run((ctx) =>
        ctx.db.patch("passengerExportOperations", operationId, { verifiedPassportsOnly: stored })
      );
      await expect(
        runWorker(f, () => Promise.reject(new Error("The worker stopped.")))
      ).rejects.toThrow("The worker stopped.");
      const before = await f.t.run((ctx) => ctx.db.query("passengerExportSourceChunks").collect());
      expect(before.map((chunk) => chunk.rowCount)).toEqual([100]);

      await setCheck(f, ids["GUEST000 SYNTHETIC"], undefined);
      await f.ops.action(api.crm.passportActions.removePassport, {
        travellerId: ids["GUEST001 SYNTHETIC"],
      });
      expect(await start()).toEqual({ operationId });
      await runWorker(f);

      const { operation, rows } = await sheetOf(f, operationId);
      const printed = JSON.stringify(rows);
      expect(printed).not.toContain("L8989001");
      if (exportKind === "exceptions") {
        expect(rows.map((row) => [row.SURNAME, row["What Needs Doing"]])).toEqual([
          ["GUEST000", "Details not checked"],
          ["GUEST001", "No passport scan; No passport details"],
        ]);
      } else {
        expect(rows).toHaveLength(101);
        // Only the verified-only file leaves the reset check out; both keep the guests after it.
        expect(printed.includes("L8989000")).toBe(stored !== true);
        expect(printed).toContain("L8989002");
        expect(printed).toContain("L8989100");
      }
      expect(operation).toMatchObject({ attemptCount: 2, sourceChunkCount: 2 });
      expect(operation?.verifiedPassportsOnly).toBe(stored);
    }
  );
});

describe("the insurance sheet", () => {
  test("carries the trip's dates from one record, and no unverified passport", async () => {
    const f = await setup();
    const batch = (
      batchCode: string,
      dates: { travelEndDate?: string; travelStartDate?: string }
    ) =>
      f.t.run((ctx) =>
        ctx.db.insert("travelBatches", {
          batchCode,
          batchReference: `JC-SHEETS / ${batchCode}`,
          confirmedPax: 2,
          createdAt: NOW,
          createdBy: `${ISSUER}|ops`,
          jobCardId: f.jobCardId,
          status: "Open",
          updatedAt: NOW,
          ...dates,
        })
      );
    await addGuests(f, {
      "ERIKSSON ANNA MARIA": {
        checkStatus: "verified",
        fields: SPECIMEN,
        traveller: {
          travelBatchId: await batch("B01", {
            travelEndDate: "2027-05-18",
            travelStartDate: "2027-05-10",
          }),
        },
      },
      "OPEN OLGA": {
        checkStatus: "verified",
        fields: { ...SPECIMEN, number: "L898902C4" },
        traveller: { travelBatchId: await batch("B02", { travelStartDate: "2027-05-10" }) },
      },
      "PENDING PAT": {
        fields: { ...SPECIMEN, number: "L898902C5", sex: "M" },
        traveller: { gender: "Male", travelDate: "2026-12-28" },
      },
    });
    const sheet = await exportSheet(f, "insurance");
    expect(sheet.operation).toMatchObject({
      fileName: "JC-SHEETS-insurance.xlsx",
      rowsProcessed: 3,
      verifiedPassportsOnly: true,
    });
    const cells = sheet.rows.map((row) => sheet.headers.slice(1).map((header) => row[header]));
    expect(cells).toEqual([
      [
        "ERIKSSON",
        "ANNA MARIA",
        "FEMALE",
        "12-Aug-1974",
        "UTOPIA",
        "L898902C3",
        "15-Apr-2032",
        "9000000001",
        "10-May-2027",
        "18-May-2027",
        "JC-SHEETS / B01",
      ],
      [
        "OPEN",
        "OLGA",
        "FEMALE",
        "12-Aug-1974",
        "UTOPIA",
        "L898902C4",
        "15-Apr-2032",
        "9000000001",
        "10-May-2027",
        // The Job Card ends before this batch starts, so its end date is not this guest's.
        "",
        "JC-SHEETS / B02",
      ],
      ["PENDING", "PAT", "MALE", "", "", "", "", "9000000001", "01-Mar-2027", "08-Mar-2027", ""],
    ]);
    const all = await exportSheet(f, "insurance", { verifiedPassportsOnly: false });
    expect(all.rows[2]).toMatchObject({ Nationality: "UTOPIA", "Passport Number": "L898902C5" });
  });
});

describe("the exceptions sheet", () => {
  test("lists only the guests who need work, and never a passport number or birth date", async () => {
    const f = await setup();
    await addGuests(f, {
      "NOTHING NED": {},
      "READY RITA": { checkStatus: "verified", fields: SPECIMEN, scan: true },
      "SCANNED SIA": { scan: true },
      "SHARED SAM": {
        checkStatus: "verified",
        fields: { ...SPECIMEN, number: "K1234567" },
        scan: true,
      },
      // The same number as it might be typed by hand.
      "SHARED SUE": {
        checkReason: "name_mismatch",
        checkStatus: "correction_required",
        fields: { ...SPECIMEN, number: "k123 4567" },
        scan: true,
      },
    });
    const sheet = await exportSheet(f, "exceptions");
    expect(
      sheet.rows.map((row) => [
        row["Sl.no."],
        row.SURNAME,
        row["Passport Check"],
        row["What Needs Doing"],
      ])
    ).toEqual([
      ["1", "NOTHING", "No passport", "No passport scan; No passport details"],
      ["2", "SCANNED", "Not checked", "No passport details; Details not checked"],
      ["3", "SHARED", "Verified", "Same passport number as SHARED SUE"],
      [
        "4",
        "SHARED",
        "Correction required",
        "Correction required: the name does not match the passport; Same passport number as SHARED SAM",
      ],
    ]);
    // Four of the five guests are listed; there is no passport choice to store.
    expect(sheet.operation).toMatchObject({
      fileName: "JC-SHEETS-passport-exceptions.xlsx",
      rowsProcessed: 4,
      status: "completed",
    });
    expect(sheet.operation?.verifiedPassportsOnly).toBeUndefined();

    // Nor do the chunks the worker stores on the way.
    const chunks = await f.t.run(async (ctx) => {
      const stored = await ctx.db.query("passengerExportSourceChunks").collect();
      const blobs = await Promise.all(stored.map((chunk) => ctx.storage.get(chunk.storageId)));
      return await Promise.all(blobs.map((blob) => blob?.text()));
    });
    expect(chunks.join("")).toContain("READY RITA");
    for (const text of [JSON.stringify(sheet.rows), chunks.join("")]) {
      for (const secret of ["L898902C3", "K1234567", "k123 4567", "1974", "12-Aug", "ZENITH"]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  test("says so when nobody needs work", async () => {
    const f = await setup();
    await addGuests(f, {
      "READY RITA": { checkStatus: "verified", fields: SPECIMEN, scan: true },
    });
    const sheet = await exportSheet(f, "exceptions");
    expect(sheet.operation?.rowsProcessed).toBe(0);
    expect(sheet.rows.map((row) => row["Sl.no."])).toEqual([
      "No guest on this Job Card needs passport work.",
    ]);
  });
});

test("a guest stored by full name only gets no guessed surname on either new sheet", async () => {
  const f = await setup();
  await addGuests(f, {
    "full name only": {
      checkStatus: "verified",
      fields: SPECIMEN,
      scan: true,
      traveller: { fullName: "Anna Maria Eriksson", givenName: undefined, surname: undefined },
    },
    // A passport can leave the surname blank, so given names alone are recorded names.
    "one name": {
      checkStatus: "verified",
      fields: { ...SPECIMEN, number: "L898902C4" },
      scan: true,
      traveller: { fullName: "Utopia Ann", givenName: "Utopia Ann", surname: "" },
    },
  });
  const names = async (exportKind: PassengerExportKind) =>
    (await exportSheet(f, exportKind)).rows.map((row) => [row.SURNAME, row["GIVEN NAME"]]);
  expect(await names("insurance")).toEqual([
    ["", "Anna Maria Eriksson"],
    ["", "Utopia Ann"],
  ]);
  const exceptions = await exportSheet(f, "exceptions");
  expect(
    exceptions.rows.map((row) => [row.SURNAME, row["GIVEN NAME"], row["What Needs Doing"]])
  ).toEqual([["", "Anna Maria Eriksson", "Surname and given names not recorded"]]);
  // The sheets from before keep the split that agents already read.
  expect((await names("passport"))[0]).toEqual(["Anna", "Maria Eriksson"]);
});

describe("the counts before exporting", () => {
  test("put every guest in one group, by the exceptions sheet's rules", async () => {
    const f = await setup();
    await addGuests(f, {
      "EXPIRED EVE": { fields: { ...SPECIMEN, expiryDate: "2026-12-25" }, scan: true },
      "NOTHING NED": {},
      "PENDING PAT": { fields: SPECIMEN },
      "READY RITA": { checkStatus: "verified", fields: SPECIMEN, scan: true },
      "SCANNED SIA": { scan: true },
      "SHORT SAM": {
        checkStatus: "verified",
        fields: { ...SPECIMEN, expiryDate: "2027-08-30" },
        scan: true,
      },
      "WRONG WILL": { checkReason: "other", checkStatus: "correction_required", fields: SPECIMEN },
    });
    const counts = await f.ops.action(api.crm.importActions.countPassengerExportPassports, {
      exportKind: "passport",
      jobCardId: f.jobCardId,
    });
    expect(counts).toEqual({
      complete: true,
      correctionRequired: 1,
      expiredOrTooClose: 2,
      noPassport: 1,
      notChecked: 3,
      notTravelling: 0,
      total: 7,
      verified: 2,
    });
  });

  test("read past the first page of a large group", async () => {
    const f = await setup();
    await addGuests(
      f,
      Object.fromEntries(
        Array.from({ length: 230 }, (_, index): [string, Guest] => [
          `GUEST${String(index).padStart(3, "0")} SYNTHETIC`,
          index % 2 === 0 ? { checkStatus: "verified", fields: SPECIMEN } : {},
        ])
      )
    );
    expect(
      await f.ops.action(api.crm.importActions.countPassengerExportPassports, {
        exportKind: "exceptions",
        jobCardId: f.jobCardId,
      })
    ).toMatchObject({ complete: true, noPassport: 115, total: 230, verified: 115 });
  });
});

describe("who may make and count the new sheets", () => {
  const allowed = {
    exceptions: ["tm-operations", "visa"],
    insurance: ["tm-operations", "visa"],
    // Ticketing keeps the sheet it has today, and its counts with it.
    passenger: ["ticketing", "tm-operations", "tm-ticketing", "visa"],
  } satisfies Partial<Record<PassengerExportKind, (keyof typeof OTHER_STAFF)[]>>;

  for (const exportKind of ["exceptions", "insurance", "passenger"] as const) {
    test(`${exportKind}: ${allowed[exportKind].join(", ")} and nobody else`, async () => {
      const f = await setup();
      await addGuests(f, { "PENDING PAT": { fields: SPECIMEN } });
      const may = async (request: Promise<unknown>) => {
        try {
          await request;
          return true;
        } catch (error) {
          expect(String(error)).toContain("FORBIDDEN");
          return false;
        }
      };
      const { jobCardId } = f;
      const outcomes = await Promise.all(
        Object.keys(OTHER_STAFF).map(async (key) => {
          const { countPassengerExportPassports, startPassengerExport } = api.crm.importActions;
          const staff = f.actor(key);
          const [started, counted] = await Promise.all([
            may(
              staff.action(startPassengerExport, {
                commandId: newCommandId(),
                exportKind,
                jobCardId,
              })
            ),
            may(staff.action(countPassengerExportPassports, { exportKind, jobCardId })),
          ]);
          expect(counted).toBe(started);
          return started ? [key] : [];
        })
      );
      expect(outcomes.flat().sort()).toEqual([...allowed[exportKind]].sort());
      // Nobody signed out either, and a refusal stores no operation.
      expect(
        await may(
          f.t.action(api.crm.importActions.countPassengerExportPassports, { exportKind, jobCardId })
        )
      ).toBe(false);
      const operations = await f.t.run((ctx) =>
        ctx.db.query("passengerExportOperations").collect()
      );
      expect(operations).toHaveLength(allowed[exportKind].length);
    });
  }

  test("neither can be imported", async () => {
    const f = await setup();
    for (const importKind of ["insurance", "exceptions"]) {
      await expect(
        f.ops.action(api.crm.importActions.previewPassengerImport, {
          jobCardId: f.jobCardId,
          rows: [
            // SAFETY: the kind is the value under test; the validator must refuse it.
            fromAny<never, unknown>({
              foodPreference: "Veg",
              fullName: "Eriksson Anna Maria",
              guestType: "Client",
              id: "row-1",
              importKey: "row-1",
              importKind,
              passport: {},
              paymentType: "Company Paid",
              roomType: "Twin",
              sourceRowNumber: 2,
              sourceSheet: "Sheet",
              visaRequired: false,
            }),
          ],
        })
      ).rejects.toThrow("Validator error");
    }
  });
});
