import { describe, expect, test } from "bun:test";
import type { PassengerKind } from "@convex/crm/passengerKindPolicy";
import {
  PASSENGER_EXPORT_HEADERS,
  PASSPORT_EXPORT_HEADERS,
  ROOMING_EXPORT_HEADERS,
  TRAVELLER_MASTER_EXPORT_HEADERS,
  VISA_EXPORT_HEADERS,
} from "./passengerSpreadsheetHeaders";
import { sheetKindOf } from "./sheetKind";
import { parsePassengerWorkbookFile, parseTravellerMasterWorkbookFile } from "./spreadsheetImports";
import { workbookArrayBufferFromSheets } from "./workbookAdapter";

async function kindOf(headings: string[]) {
  const row = headings.map((_, index) => `Made up ${index}`);
  const file = new File(
    [await workbookArrayBufferFromSheets({ Sheet1: [headings, row] })],
    "a.xlsx"
  );
  const [everybody, airline] = await Promise.all([
    parseTravellerMasterWorkbookFile(file),
    parsePassengerWorkbookFile(file),
  ]);
  return sheetKindOf(everybody.reading, airline.reading);
}

const OWN: [PassengerKind, string[]][] = [
  ["passenger", PASSENGER_EXPORT_HEADERS],
  ["passport", PASSPORT_EXPORT_HEADERS],
  ["rooming", ROOMING_EXPORT_HEADERS],
  ["traveller", TRAVELLER_MASTER_EXPORT_HEADERS],
  ["visa", VISA_EXPORT_HEADERS],
];
const STAFF: [PassengerKind, string[]][] = [
  ["traveller", ["Name", "Mobile", "Meal", "Hub"]],
  // The layout staff could not import: everybody, with a visa column among the rest.
  [
    "traveller",
    ["Surname", "Given Name", "Passport Number", "Contact No", "Email Id", "HUB", "Visa Status"],
  ],
  ["traveller", ["Name", "Meal", "Hub", "Room Type"]],
  ["passport", ["Surname", "Given Name", "Passport Number", "Passport expiry date"]],
  ["rooming", ["Name", "Room Type"]],
  ["visa", ["Name", "Passport Number", "Visa Status"]],
  ["passenger", ["Name As per Govt. ID Proof", "WILLING TO GO"]],
];

describe("What a sheet is, from its columns", () => {
  test.each(OWN)("the CRM's own %s sheet is seen as one when it comes back", async (kind, own) => {
    expect(await kindOf(own)).toBe(kind);
  });

  test.each(STAFF)("a sheet staff made themselves: %s", async (kind, headings) => {
    expect(await kindOf(headings)).toBe(kind);
  });
});
