import { getFunctionAddress } from "convex/server";
import { describe, expect, test } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import type { ActionCtx } from "../../../convex/_generated/server";
import { commitFlightImportForTest } from "../../../convex/crm/flightImports";
import { commitPassengerImportAction } from "../../../convex/crm/passengerImportCommit";
import { decryptPassportDetails } from "../../../convex/lib/encryption";
import { guestContactPatch, savedPhone } from "../../../convex/lib/guestContacts";
import {
  commitRows,
  type Harness,
  installImportEncryptionKey,
  passportsOf,
  setup,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";
import { importSheet, rowsOfSheet } from "../../../test-helpers/passengerImportSheets";
import {
  combinePassengerImportBatchResults,
  passengerImportCommitRequests,
  runPassengerImportBatchSequence,
} from "./passengerImportClient";
import { FLIGHT_EXPORT_HEADER, parseFlightWorkbook } from "./spreadsheetImports";
import { workbookFromSheets } from "./workbookAdapter";

installImportEncryptionKey();

const HEADINGS = [
  "SURNAME",
  "GIVEN NAME",
  "Date of Birth As per passport",
  "Contact Number",
  "Passport Number",
];
const row = (surname: string, given: string, born: string, phone: string, number = "") => [
  surname,
  given,
  born,
  phone,
  number,
];
const MEERA = row("", "MEERA", "12-Aug-1974", "9000000001");

/** One press of the upload button: every request of the sheet, as the browser sends them. */
async function upload(
  f: Harness,
  rows: ReturnType<typeof rowsOfSheet>,
  uploadId: string,
  person: Pick<Harness["ops"], "action"> = f.ops
) {
  const requests = await passengerImportCommitRequests(f.jobCardId, rows, uploadId);
  const results = await runPassengerImportBatchSequence(requests, (request) =>
    person.action(api.crm.importActions.commitPassengerImport, request)
  );
  return combinePassengerImportBatchResults(results, rows.length);
}

describe("A sheet that is edited and uploaded again", () => {
  test.each([
    ["another phone", row("", "MEERA", "12-Aug-1974", "9000000002")],
    ["another birth date", row("", "MEERA", "13-Aug-1974", "9000000001")],
    ["no birth date", row("", "MEERA", "", "9000000001")],
    ["a passport number", row("", "MEERA", "12-Aug-1974", "9000000001", "Z7654321")],
    ["a surname", row("IYER", "MEERA", "12-Aug-1974", "9000000001")],
    ["a surname and a passport number", row("IYER", "MEERA", "12-Aug-1974", "9000000001", "Z1")],
  ])("finds the guest with one name again: %s", async (_edit, edited) => {
    const f = await setup();
    await importSheet(f, "traveller", HEADINGS, MEERA);
    const again = await importSheet(f, "traveller", HEADINGS, edited);
    expect(again.previewed).toEqual(["update"]);
    expect(again.saved).toEqual(["updated"]);
    expect(await travellersOf(f)).toHaveLength(1);
  });

  test("keeps twins who share a birth date and a phone apart, also when they come in two sheets", async () => {
    const f = await setup();
    const twin = (given: string) => row("KHAN", given, "12-Aug-1990", "9000000001");
    await importSheet(f, "traveller", HEADINGS, twin("MOHAMMED"));
    await importSheet(f, "traveller", HEADINGS, twin("MOHAMMED ALI"));
    expect((await travellersOf(f)).map(({ fullName }) => fullName).sort()).toEqual([
      "KHAN MOHAMMED",
      "KHAN MOHAMMED ALI",
    ]);
  });

  test("says in the preview whom it gives a surname", async () => {
    const f = await setup();
    await importSheet(f, "traveller", HEADINGS, MEERA);
    const rows = rowsOfSheet(
      "traveller",
      HEADINGS,
      row("IYER", "MEERA", "12-Aug-1974", "9000000001")
    );
    const preview = await f.ops.action(api.crm.importActions.previewPassengerImport, {
      jobCardId: f.jobCardId,
      rows,
    });
    expect(preview.rows[0]?.message).toBe(
      "This guest is saved as “MEERA”. The row adds the surname."
    );
  });

  test("never puts “NA” over a saved phone or passport date", async () => {
    const f = await setup();
    const headings = [...HEADINGS, "Passport expiry date"];
    await importSheet(f, "traveller", headings, [
      ...row("RAO", "ISHA", "12-Aug-1990", "9000000001", "Z1"),
      "01-Jan-2031",
    ]);
    await importSheet(f, "traveller", headings, [...row("RAO", "ISHA", "NA", "NA", "Z1"), "NA"]);
    const [[guest], [passport]] = await Promise.all([travellersOf(f), passportsOf(f)]);
    expect(guest?.contactNo).toBe("9000000001");
    expect(decryptPassportDetails(passport?.encryptedPayload ?? "")).toMatchObject({
      dateOfBirth: "1990-08-12",
      expiryDate: "2031-01-01",
    });
  });

  test("asks when the row adds more than a surname", async () => {
    const f = await setup();
    await importSheet(f, "traveller", HEADINGS, MEERA);
    const longer = row("", "MEERA DEVI", "12-Aug-1974", "9000000001");
    expect((await importSheet(f, "traveller", HEADINGS, longer)).previewed).toEqual(["refuse"]);
    expect(await travellersOf(f)).toHaveLength(1);
  });

  test("asks when only the phone says that a longer name is the same guest", async () => {
    const f = await setup();
    await importSheet(f, "traveller", HEADINGS, row("", "MEERA", "", "9000000001"));
    const again = await importSheet(
      f,
      "traveller",
      HEADINGS,
      row("IYER", "MEERA", "", "9000000001")
    );
    expect(again.previewed).toEqual(["refuse"]);
    expect(again.messages[0]).toContain("under a shorter or longer name");
    expect(await travellersOf(f)).toHaveLength(1);
  });

  test("adds a relative who shares a phone and part of the name but not the birth date", async () => {
    const f = await setup();
    await importSheet(f, "traveller", HEADINGS, MEERA);
    const again = await importSheet(
      f,
      "traveller",
      HEADINGS,
      MEERA,
      row("IYER", "MEERA", "02-Mar-2001", "9000000001")
    );
    expect(again.previewed).toEqual(["update", "create"]);
    expect(await travellersOf(f)).toHaveLength(2);
  });

  test("a new upload finds the guests, and a retry of one upload says the same again", async () => {
    const f = await setup();
    const rows = rowsOfSheet("traveller", HEADINGS, MEERA, row("RAO", "ISHA", "", "", "Z1"));
    const counted = async (uploadId: string) => {
      const { created, failed, updated } = await upload(f, rows, uploadId);
      return { created, failed, updated };
    };
    expect(await counted("first")).toEqual({ created: 2, failed: 0, updated: 0 });
    expect(await counted("first")).toEqual({ created: 2, failed: 0, updated: 0 });
    expect(await counted("second")).toEqual({ created: 0, failed: 0, updated: 2 });
    expect(await counted("second")).toEqual({ created: 0, failed: 0, updated: 2 });
    expect(await travellersOf(f)).toHaveLength(2);
  });
});

describe("A guest saved as born in 2067, when the sheet says 12/06/67 again", () => {
  const ROHAN = (born: string, phone = "", number = "") =>
    row("MEHTA", "ROHAN", born, phone, number);
  const birthDatesOf = async (f: Harness) =>
    (await passportsOf(f)).map(
      ({ encryptedPayload }) => decryptPassportDetails(encryptedPayload).dateOfBirth
    );

  test.each([
    ["with neither phone nor number", ROHAN("12/06/2067"), ROHAN("12/06/67")],
    ["by phone", ROHAN("12/06/2067", "9000000001"), ROHAN("12/06/67", "9000000001")],
    ["with a new phone", ROHAN("12/06/2067", "9000000001"), ROHAN("12/06/67", "9000000002")],
    ["by number", ROHAN("12/06/2067", "", "Z7654321"), ROHAN("12/06/67", "", "Z7654321")],
    ["with a first number", ROHAN("12/06/2067"), ROHAN("12/06/67", "", "Z7654321")],
  ])("stays one guest and gets the right year: %s", async (_found, saved, onSheet) => {
    const f = await setup();
    await importSheet(f, "traveller", HEADINGS, saved);
    expect(await birthDatesOf(f)).toEqual(["2067-06-12"]);
    const again = await importSheet(f, "traveller", HEADINGS, onSheet);
    expect(again.previewed).toEqual(["update"]);
    expect(again.saved).toEqual(["updated"]);
    expect(again.messages.join()).toContain("changes the saved");
    expect(await travellersOf(f)).toHaveLength(1);
    expect(await birthDatesOf(f)).toEqual(["1967-06-12"]);
  });

  test("two of one name without numbers are left for staff, and nobody is added or changed", async () => {
    const f = await setup();
    await importSheet(f, "traveller", HEADINGS, ROHAN("12/06/2067"), ROHAN("01/02/2070"));
    const again = await importSheet(f, "traveller", HEADINGS, ROHAN("12/06/67"), ROHAN("01/02/70"));
    expect(again.previewed).toEqual(["refuse", "refuse"]);
    expect(again.messages[0]).toContain("Two or more guests on this Job Card have this name");
    expect(await travellersOf(f)).toHaveLength(2);
    expect((await birthDatesOf(f)).sort()).toEqual(["2067-06-12", "2070-02-01"]);
  });
});

describe("Two staff and one sheet at the same moment", () => {
  test("nobody is there twice, and nobody is told of a conflict", async () => {
    const f = await setup();
    await f.t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: "https://import-guests.test|two",
        createdAt: 0,
        email: "two@import-guests.test",
        emailNormalized: "two@import-guests.test",
        name: "Synthetic two",
        roles: ["Operations Head", "Head of Ticketing"],
        updatedAt: 0,
      })
    );
    const two = f.t.withIdentity({
      email: "two@import-guests.test",
      issuer: "https://import-guests.test",
      subject: "two",
      tokenIdentifier: "https://import-guests.test|two",
    });
    const people = Array.from({ length: 60 }, (_, at) =>
      row("RAO", `GUEST${at}`, "12-Aug-1990", "9000000001", at % 2 ? `Z${at}` : "")
    );
    const rows = rowsOfSheet("traveller", HEADINGS, ...people);
    const [one, other] = await Promise.all([upload(f, rows, "one"), upload(f, rows, "other", two)]);
    expect([one.failed, other.failed]).toEqual([0, 0]);
    expect(one.created + other.created).toBe(60);
    expect(await travellersOf(f)).toHaveLength(60);
    expect(await upload(f, rows, "later", two)).toMatchObject({
      created: 0,
      failed: 0,
      updated: 60,
    });
  });

  test("a detail that differs is still a conflict", async () => {
    const f = await setup();
    const sheet = (phone: string) =>
      rowsOfSheet("traveller", HEADINGS, row("RAO", "MEERA", "12-Aug-1990", phone, "Z1112223"));
    const [access, [request]] = await Promise.all([
      opsAccess(f),
      passengerImportCommitRequests(f.jobCardId, sheet("9000000001")),
    ]);
    if (!request) {
      throw new Error("expected a request");
    }
    const result = await f.ops.action(async (ctx) => {
      let isFirst = true;
      const late: ActionCtx = {
        ...ctx,
        runMutation: async (reference, ...rest) => {
          const isSave = getFunctionAddress(reference).name?.endsWith(":commitPassengerImportRow");
          if (isSave && isFirst) {
            isFirst = false;
            // Somebody else saves her with another phone, after this upload was compared.
            await commitRows(f, sheet("9000000002"));
          }
          return await ctx.runMutation(reference, ...rest);
        },
      };
      return await commitPassengerImportAction(late, access, request);
    });
    expect(result).toMatchObject({ created: 0, failed: 1 });
    expect((await travellersOf(f)).map(({ contactNo }) => contactNo)).toEqual(["9000000002"]);
  });
});

describe("A Job Card with more guests than one function may read", () => {
  test("takes a second sheet with new and known guests", async () => {
    const f = await setup();
    const GUESTS = 4500;
    const inserted = Array.from({ length: GUESTS / 500 }, (_, part) => part * 500);
    for (const from of inserted) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction holds a few hundred writes.
      await f.t.run((ctx) =>
        Promise.all(
          Array.from({ length: 500 }, (_, at) =>
            ctx.db.insert("travellers", {
              callingStatus: "Pending",
              createdAt: 0,
              createdBy: "synthetic-ops",
              foodPreference: "Veg",
              fullName: `RAO GUEST${from + at}`,
              givenName: `GUEST${from + at}`,
              guestType: "Client",
              jobCardId: f.jobCardId,
              passportStatus: "Pending",
              paymentType: "Company Paid",
              roomType: "Twin",
              surname: "RAO",
              ticketStatus: "Pending Issue",
              updatedAt: 0,
              visaRequired: false,
              visaStatus: "Not Required",
            })
          )
        )
      );
    }
    // Every other one of the hundred is on the Job Card, the last of them beyond the old limit.
    const known = Array.from({ length: 50 }, (_, at) => GUESTS - 1 - at * 90);
    const people = known.flatMap((at) => [
      row("RAO", `GUEST${at}`, "", "9000000001"),
      row("NEW", `GUEST${at}`, "", "9000000001"),
    ]);
    const rows = rowsOfSheet("traveller", HEADINGS, ...people);
    expect(await upload(f, rows, "second")).toMatchObject({
      created: 50,
      failed: 0,
      updated: 50,
    });
    const access = await opsAccess(f);
    const pages: number[] = [];
    let cursor: string | null = null;
    do {
      // biome-ignore lint/performance/noAwaitInLoops: each page starts where the last one ended.
      const page: { cursor: string | null; guests: unknown[] } = await f.t.query(
        internal.crm.imports.listImportGuests,
        { access, cursor, jobCardId: f.jobCardId }
      );
      pages.push(page.guests.length);
      ({ cursor } = page);
    } while (cursor !== null);
    expect(pages.reduce((sum, count) => sum + count, 0)).toBe(GUESTS + 50);
    // Each guest takes a read or two, and a function may make 4,096.
    expect(Math.max(...pages)).toBeLessThanOrEqual(1000);
  }, 60_000);
});

describe("What a traveller master adds to a guest", () => {
  const headings = ["SURNAME", "GIVEN NAME", "Passport Number", "Place of Issue", "Email id"];
  const person = (email: string) => ["IYER", "MEERA", "Z7654321", "MUMBAI", email];

  test("an email only where none is saved, and never from another sheet", async () => {
    const f = await setup();
    const emails = async () => (await travellersOf(f)).map(({ email }) => email);
    await importSheet(f, "passport", headings, person("passport@example.test"));
    expect(await emails()).toEqual([undefined]);
    await importSheet(f, "traveller", headings, person("Meera@Example.test"));
    expect(await emails()).toEqual(["meera@example.test"]);
    await importSheet(f, "traveller", headings, person("other@example.test"));
    expect(await emails()).toEqual(["meera@example.test"]);
  });

  test("the place of issue of the passport", async () => {
    const f = await setup();
    await importSheet(f, "traveller", headings, person(""));
    const [saved] = await passportsOf(f);
    expect(decryptPassportDetails(saved?.encryptedPayload ?? "")).toMatchObject({
      number: "Z7654321",
      placeOfIssue: "MUMBAI",
    });
  });
});

describe("What an import saves is what the CRM's own forms save", () => {
  test.each(["+91 98765 00001", "98765 00001", "0091-98765-00001", "ask the dealer"])(
    "the phone %s",
    async (phone) => {
      const f = await setup();
      await importSheet(
        f,
        "traveller",
        ["SURNAME", "GIVEN NAME", "Contact Number"],
        ["IYER", "MEERA", phone]
      );
      const [added] = await travellersOf(f);
      expect(added?.contactNo).toBe(savedPhone(phone));
      const typed = () => guestContactPatch({ contactNo: phone }, "ops", 0).contactNo;
      if (phone === "ask the dealer") {
        // A form refuses it. An import keeps the row, with the cell as it stands.
        expect(typed).toThrow("Enter a cell number");
      } else {
        expect(added?.contactNo).toBe(typed());
      }
    }
  );

  test("the seats of a PNR, counted from its tickets", async () => {
    const f = await setup();
    const headings = ["SURNAME", "Name As per Govt. ID Proof", "Passport no ", "International PNR"];
    const guests = ["MEERA", "RAVI", "ISHA"].map((name, at) => ["IYER", name, `P${at}`, "ABC123"]);
    await importSheet(f, "passenger", headings, ...guests);
    await importSheet(f, "passenger", headings, ...guests, ["RAO", "ANIL", "P9", "ABC123"]);
    const [pnrs, tickets] = await f.t.run((ctx) =>
      Promise.all([ctx.db.query("pnrs").collect(), ctx.db.query("tickets").collect()])
    );
    const issued = tickets.filter(({ ticketStatus }) => ticketStatus === "Issued").length;
    expect(issued).toBe(4);
    expect(pnrs.map(({ issuedSeats, totalSeats }) => [issuedSeats, totalSeats])).toEqual([[4, 4]]);
  });
});

describe("The other imports, cut off and run again", () => {
  test("a flight that is in the sheet twice is saved once, and one of another day beside it", async () => {
    const f = await setup();
    const flight = (day: string) => [day, "Test Air", "TA 101", "10:00", "DEL", "12:00", "GOI"];
    const [first, nextDay] = [flight("12-Jan-27"), flight("13-Jan-27")];
    const { groups } = parseFlightWorkbook(
      workbookFromSheets({ Goa: [[...FLIGHT_EXPORT_HEADER], first, first, nextDay] })
    );
    const args = { groups, jobCardId: f.jobCardId };
    const result = await f.ops.mutation(api.crm.imports.commitFlightImport, args);
    expect(result).toMatchObject({ createdSegments: 2, totalSegments: 2 });
    await f.ops.mutation(api.crm.imports.commitFlightImport, args);
    const saved = await f.t.run((ctx) => ctx.db.query("flightSegments").collect());
    expect(saved.map(({ dateLabel }) => dateLabel)).toEqual(["12-Jan-27", "13-Jan-27"]);
  });

  test("a flight sheet is saved whole or not at all, and whole the next time", async () => {
    const f = await setup();
    const flight = (at: number) => ({
      airline: "Test Air",
      dateLabel: `1${at}-Feb-27`,
      destination: "DXB",
      flightNumber: `TA ${at}`,
      id: `Group:1:${at + 1}`,
      importKey: `group|0|${at}|ta-${at}`,
      origin: "BOM",
      segmentIndex: at,
      sourceGroupIndex: 0,
      sourceSheet: "Group",
    });
    const args = {
      groups: [
        {
          groupIndex: 0,
          id: "Group:1",
          name: "Group itinerary 1",
          segments: [flight(0), flight(1), flight(2)],
          sourceSheet: "Group",
        },
      ],
      jobCardId: f.jobCardId,
    };
    const saved = () => f.t.run((ctx) => ctx.db.query("flightSegments").collect());
    const cutOff = f.t.run(async (ctx) => {
      await commitFlightImportForTest(ctx, args, await opsAccess(f));
      throw new Error("fetch failed");
    });
    await expect(cutOff).rejects.toThrow("fetch failed");
    expect(await saved()).toHaveLength(0);
    await f.ops.mutation(api.crm.imports.commitFlightImport, args);
    expect(await saved()).toHaveLength(3);
    await f.ops.mutation(api.crm.imports.commitFlightImport, args);
    expect(await saved()).toHaveLength(3);
  });
});

/** What the office account of the harness may do. */
async function opsAccess(f: Harness) {
  const access = await f.ops.query(api.crm.staff.getMyPortalAccess, {});
  if (!access) {
    throw new Error("expected portal access");
  }
  return access;
}

describe("A guest whose save was cut off", () => {
  const people = [row("RAO", "MEERA", "", "", "P1"), row("SHAH", "KIRAN", "", "", "P2")];

  test.each([
    "fetch failed",
    "Your request couldn't be completed. Try again later.",
    "[Request ID: 1] Server Error",
  ])("comes in with the next upload of the same sheet: %s", async (words) => {
    const f = await setup();
    const rows = rowsOfSheet("traveller", HEADINGS, ...people);
    const [access, [request]] = await Promise.all([
      opsAccess(f),
      passengerImportCommitRequests(f.jobCardId, rows),
    ]);
    if (!request) {
      throw new Error("expected a request");
    }
    const cutOff = await f.ops.action(async (ctx) => {
      let saves = 0;
      const lossy: ActionCtx = {
        ...ctx,
        runMutation: (reference, ...rest) => {
          if (getFunctionAddress(reference).name === "crm/imports:commitPassengerImportRow") {
            saves += 1;
            if (saves === 2) {
              return Promise.reject(new Error(words));
            }
          }
          return ctx.runMutation(reference, ...rest);
        },
      };
      return await commitPassengerImportAction(lossy, access, request);
    });
    expect(cutOff).toMatchObject({ created: 1, failed: 1, remaining: 1 });
    await f.ops.action(api.crm.importActions.commitPassengerImport, request);
    expect((await travellersOf(f)).map(({ fullName }) => fullName).sort()).toEqual([
      "RAO MEERA",
      "SHAH KIRAN",
    ]);
  });

  test("counts as created only once, also after an upload in which a row failed", async () => {
    const f = await setup();
    const headings = ["SURNAME", "GIVEN NAME", "Passport Number", "Travel Batch"];
    const sheet = [
      ["SHAH", "KIRAN", "P2", ""],
      ["RAO", "MEERA", "P1", "B01"],
    ];
    const rows = rowsOfSheet("rooming", headings, ...sheet);
    const counted = async (uploadId: string) => {
      const { created, failed, updated } = await upload(f, rows, uploadId);
      return { created, failed, updated };
    };
    expect(await counted("first")).toEqual({ created: 1, failed: 1, updated: 0 });
    expect(await counted("second")).toEqual({ created: 0, failed: 1, updated: 1 });
    expect(await counted("second")).toEqual({ created: 0, failed: 1, updated: 1 });
  });

  test("comes in once staff have put right what refused the row", async () => {
    const f = await setup();
    const headings = ["SURNAME", "GIVEN NAME", "Passport Number", "Travel Batch"];
    const sheet = ["RAO", "MEERA", "P1", "B01"];
    const refused = await importSheet(f, "rooming", headings, sheet);
    expect(refused.messages).toEqual([
      "Travel Batch not found for B01. Add it to the Job Card or correct the sheet, then import again.",
    ]);
    await f.t.run((ctx) =>
      ctx.db.insert("travelBatches", {
        batchCode: "B01",
        batchReference: "B01",
        confirmedPax: 1,
        createdAt: 0,
        createdBy: "synthetic-ops",
        jobCardId: f.jobCardId,
        status: "Open",
        updatedAt: 0,
      })
    );
    await importSheet(f, "rooming", headings, sheet);
    expect(await travellersOf(f)).toHaveLength(1);
  });
});
