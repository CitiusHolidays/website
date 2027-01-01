import { describe, expect, test } from "bun:test";
import {
  parsePassengerWorkbook,
  parsePassportWorkbook,
  parseRoomingWorkbook,
  parseTravellerMasterWorkbook,
  parseVisaWorkbook,
} from "../../src/lib/portal/spreadsheetImports";
import { workbookFromSheets } from "../../src/lib/portal/workbookAdapter";
import schema from "../schema";
import { buildPassengerExportRows } from "./passengerExportWorkbook";

/** Sheets that staff download, fill in and bring back, with what reads each of them. */
const SHEETS = {
  passenger: { name: "Passengers", read: parsePassengerWorkbook },
  passport: { name: "Passport", read: parsePassportWorkbook },
  rooming: { name: "Rooming", read: parseRoomingWorkbook },
  traveller: { name: "Master list", read: parseTravellerMasterWorkbook },
  visa: { name: "Visa", read: parseVisaWorkbook },
} as const;
const KINDS = ["passenger", "passport", "rooming", "traveller", "visa"] as const;
/** The choices each sheet has a column for. One that is lost altogether would bring nothing back. */
const CARRIED = {
  passenger: ["foodPreference"],
  passport: [],
  rooming: ["foodPreference", "roomType"],
  traveller: ["foodPreference"],
  visa: ["paymentType", "visaStatus"],
};
const TODAY = "2026-12-26";
const { travellers } = schema.tables;

/** Every choice a traveller can have, read from the database's own rules. */
const CHOICES = Object.entries(travellers.validator.fields).flatMap(([field, validator]) => {
  const values =
    validator.kind === "union"
      ? validator.members.flatMap((member) =>
          member.kind === "literal" ? [String(member.value)] : []
        )
      : [];
  return values.length > 1 ? [{ field, values }] : [];
});

function bringBack(kind: (typeof KINDS)[number], choice: Record<string, string>) {
  const { name, read } = SHEETS[kind];
  const traveller = {
    fullName: "Asha Rao",
    givenName: "Asha",
    passport: {},
    surname: "Rao",
    ticketing: {},
    visa: { appointmentDate: "", notes: "", status: choice.visaStatus ?? "" },
    ...choice,
  };
  const rows = buildPassengerExportRows(kind, [traveller], TODAY);
  const [first] = read(workbookFromSheets({ [name]: rows })).rows;
  return new Map(Object.entries(first ?? {}));
}

describe("a sheet that is filled in and brought back", () => {
  for (const kind of KINDS) {
    const carried = CHOICES.map(({ field, values }) => ({
      back: values.map((value) => bringBack(kind, { [field]: value }).get(field)),
      field,
      values,
    })).filter(({ back }) => back.some((value) => value !== undefined));

    test(`brings each choice on the ${kind} sheet back as it was`, () => {
      expect(carried.map(({ back, field }) => ({ [field]: back }))).toEqual(
        carried.map(({ field, values }) => ({ [field]: values }))
      );
      expect(carried.map(({ field }) => field)).toEqual(CARRIED[kind]);
    });
  }
});
