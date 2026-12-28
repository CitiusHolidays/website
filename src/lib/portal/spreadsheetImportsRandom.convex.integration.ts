import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../../convex/_generated/api";
import { decryptPassportDetails } from "../../../convex/lib/encryption";
import schema from "../../../convex/schema";
import { modules } from "../../../convex/test.setup";
import { forRandomCases, type RandomCase } from "../../../test-helpers/randomCases";
import { toPassengerImportInput } from "./passengerImportRows";
import {
  PASSENGER_EXPORT_HEADERS,
  PASSPORT_EXPORT_HEADERS,
  ROOMING_EXPORT_HEADERS,
  TRAVELLER_MASTER_EXPORT_HEADERS,
  VISA_EXPORT_HEADERS,
} from "./passengerSpreadsheetHeaders";
import {
  parsePassengerWorkbook,
  parsePassportWorkbook,
  parseRoomingWorkbook,
  parseTravellerMasterWorkbook,
  parseVisaWorkbook,
} from "./spreadsheetImports";
import { workbookFromSheets } from "./workbookAdapter";

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", btoa("0".repeat(32)));
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const ISSUER = "https://sheet-imports.test";
const NOW = Date.parse("2026-12-22T06:00:00Z");

/** Eight people, each with their own name, phone and passport. */
const PEOPLE = Array.from({ length: 8 }, (_, index) => ({
  birth: `${10 + index}/06/19${80 + index}`,
  birthDate: `19${80 + index}-06-${10 + index}`,
  contactNo: `98111000${10 + index}`,
  expiry: `${10 + index}/03/2032`,
  expiryDate: `2032-03-${10 + index}`,
  gender: index % 2 ? "Female" : "Male",
  givenName: `Given${index}`,
  passport: `P10000${10 + index}`,
  pnr: `PNR00${index % 3}`,
  surname: `Family${index}`,
}));

type Person = (typeof PEOPLE)[number];

/** What each column of every sheet says about a person. Every cell is filled in. */
function cell(person: Person, header: string, room: string) {
  switch (header.trim()) {
    case "SURNAME":
      return person.surname;
    case "GIVEN NAME":
    case "Name As per Govt. ID Proof":
      return person.givenName;
    case "Gender":
      return person.gender.toUpperCase();
    case "Contact Number":
    case "Contact No.":
      return person.contactNo;
    case "Passport Number":
    case "Passport no":
      return person.passport;
    case "Passport Issue date":
    case "Passport Issus date":
      return "01/04/2022";
    case "Passport expiry date":
    case "Passport Exp":
      return person.expiry;
    case "Date of Birth":
    case "Date of Birth As per passport":
      return person.birth;
    case "International PNR":
      return person.pnr;
    case "ROOMING Category":
      return room;
    case "Status Of Visa":
      return "Submitted";
    default:
      return "";
  }
}

const SHEETS = {
  "Master list": { headers: TRAVELLER_MASTER_EXPORT_HEADERS, parse: parseTravellerMasterWorkbook },
  Passport: { headers: PASSPORT_EXPORT_HEADERS, parse: parsePassportWorkbook },
  Rooming: { headers: ROOMING_EXPORT_HEADERS, parse: parseRoomingWorkbook },
  Ticketing: { headers: PASSENGER_EXPORT_HEADERS, parse: parsePassengerWorkbook },
  Visa: { headers: VISA_EXPORT_HEADERS, parse: parseVisaWorkbook },
};

function randomSheet(random: RandomCase) {
  const name = random.pick(["Master list", "Passport", "Rooming", "Ticketing", "Visa"] as const);
  const people = PEOPLE.filter(() => random.chance(2));
  const { headers, parse } = SHEETS[name];
  const room = random.pick(["Single", "TWIN", "Triple"]);
  const rows = people.map((person) => headers.map((header) => cell(person, header, room)));
  random.note(`${name}: ${people.map((person) => person.givenName).join(", ") || "nobody"}`);
  return { name, people, rows: parse(workbookFromSheets({ [name]: [headers, ...rows] })).rows };
}

async function office() {
  const t = convexTest({ modules, schema });
  const jobCardId = await t.run(async (ctx) => {
    const operationsOwnerId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|ops`,
      createdAt: NOW,
      email: "ops@sheet-imports.test",
      emailNormalized: "ops@sheet-imports.test",
      name: "Synthetic Ops",
      roles: ["Operations Head", "Head of Ticketing"],
      updatedAt: NOW,
    });
    return await ctx.db.insert("jobCards", {
      clientName: "Synthetic group",
      confirmedPax: 8,
      createdAt: NOW,
      createdBy: `${ISSUER}|ops`,
      jobCode: "JC/SHEET/001/26-27",
      operationsOwnerId,
      status: "Open",
      travelStartDate: "2027-03-01",
      updatedAt: NOW,
    });
  });
  const ops = t.withIdentity({
    email: "ops@sheet-imports.test",
    issuer: ISSUER,
    subject: "ops",
    tokenIdentifier: `${ISSUER}|ops`,
  });
  return {
    /** Everything the uploads have saved, without the times it was saved at. */
    saved: () =>
      t.run(async (ctx) => {
        const [travellers, passports, pnrs, tickets, visas] = await Promise.all([
          ctx.db.query("travellers").collect(),
          ctx.db.query("passportDetails").collect(),
          ctx.db.query("pnrs").collect(),
          ctx.db.query("tickets").collect(),
          ctx.db.query("visaRecords").collect(),
        ]);
        return { passports, pnrs, tickets, travellers, visas };
      }),
    upload: (rows: ReturnType<typeof randomSheet>["rows"]) =>
      ops.action(api.crm.importActions.commitPassengerImport, {
        jobCardId,
        rows: rows.map(toPassengerImportInput),
      }),
  };
}

type Saved = Awaited<ReturnType<Awaited<ReturnType<typeof office>>["saved"]>>;

function peopleSaved({ passports, travellers }: Saved) {
  return travellers
    .map((traveller) => {
      const passport = passports.find((row) => row.travellerId === traveller._id);
      const details = passport ? decryptPassportDetails(passport.encryptedPayload) : undefined;
      return {
        birthDate: details?.dateOfBirth,
        contactNo: traveller.contactNo,
        expiryDate: details?.expiryDate,
        gender: traveller.gender,
        givenName: traveller.givenName,
        passport: details?.number,
        surname: traveller.surname,
      };
    })
    .sort((left, right) => String(left.contactNo).localeCompare(String(right.contactNo)));
}

const peopleIn = (sheets: Person[]) => {
  const present = new Set(sheets);
  return PEOPLE.filter((person) => present.has(person)).map(
    ({ birth: _birth, expiry: _expiry, pnr: _pnr, ...person }) => person
  );
};

const SAVED_AFRESH = /(?:At|Payload)$/;

/** The rows without what every save writes anew: its time, and the passport encrypted once more. */
const without = <Row extends object>(rows: Row[]) =>
  rows.map((row) =>
    Object.fromEntries(Object.entries(row).filter(([key]) => !SAVED_AFRESH.test(key)))
  );

test("Whatever sheets are uploaded, each person is there once, with their own details", {
  timeout: 60_000,
}, async () => {
  await forRandomCases(4, async (random) => {
    const lab = await office();
    const uploaded: Person[] = [];
    const ticketed = new Set<Person>();
    for (let count = 0; count < 6; count += 1) {
      const sheet = randomSheet(random);
      if (sheet.people.length === 0) {
        continue;
      }
      uploaded.push(...sheet.people);
      // biome-ignore lint/performance/noAwaitInLoops: staff upload one sheet after another.
      const result = await lab.upload(sheet.rows);
      expect(result).toMatchObject({ failed: 0, processed: sheet.people.length });

      const saved = await lab.saved();
      expect(peopleSaved(saved)).toEqual(peopleIn(uploaded));

      if (sheet.name === "Ticketing") {
        for (const person of sheet.people) {
          ticketed.add(person);
        }
      }
      expect(saved.tickets).toHaveLength(ticketed.size);
      expect(saved.pnrs.map((pnr) => [pnr.pnrCode, pnr.issuedSeats]).sort()).toEqual(
        [...new Set([...ticketed].map((person) => person.pnr))]
          .sort()
          .map((pnr) => [pnr, [...ticketed].filter((person) => person.pnr === pnr).length])
      );

      expect(await lab.upload(sheet.rows)).toMatchObject({
        failed: 0,
        processed: sheet.people.length,
      });
      const again = await lab.saved();
      expect({
        passports: without(again.passports),
        pnrs: without(again.pnrs),
        tickets: without(again.tickets),
        travellers: without(again.travellers),
        visas: without(again.visas),
      }).toEqual({
        passports: without(saved.passports),
        pnrs: without(saved.pnrs),
        tickets: without(saved.tickets),
        travellers: without(saved.travellers),
        visas: without(saved.visas),
      });
    }
  });
});
