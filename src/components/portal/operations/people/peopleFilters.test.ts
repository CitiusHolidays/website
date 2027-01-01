import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Departure } from "@/lib/portal/tripNeeds";
import type { Person } from "../useTrip";
import {
  allowedColumns,
  allowedFilters,
  linesOnShow,
  NOT_SETTLED,
  type PersonLine,
  shownColumns,
} from "./peopleState";

const OFFICE = { readsExpiry: true, readsPassports: true, seesPayment: true, seesRooming: true };
const TICKETING = { ...OFFICE, readsPassports: false, seesPayment: false, seesRooming: false };
const TOUR_MANAGER = { ...TICKETING, readsExpiry: false };

const line = (id: string, person: Partial<Person>): PersonLine => ({
  person: fromPartial<Person>({
    cancellation: false,
    contactNo: "",
    foodPreference: "Veg",
    fullName: id,
    lastMinuteDrop: false,
    notRecordedFields: [],
    travelHub: "Mumbai",
    visaRequired: true,
    visaStatus: "Approved",
    ...person,
  }),
  trip: fromPartial<Departure>({
    clientName: "",
    jobCode: "",
    passportsRunningOut: [],
  }),
});
const LINES = [
  line("arrival", { visaStatus: "Visa on Arrival" }),
  line("granted", {}),
  line("none", { visaRequired: false, visaStatus: "Not Required" }),
  line("refused", { visaStatus: "Rejected" }),
  line("waiting", { travelHub: "", visaStatus: "Awaiting" }),
];
const shown = (filters: Record<string, string>) =>
  linesOnShow(LINES, {
    chosen: new Set(),
    filters,
    search: "",
    sort: "name",
    sortsDown: false,
  }).map(({ person }) => person.fullName);

test("The visas still to come are those the office has something to do for", () => {
  expect(shown({ visa: NOT_SETTLED })).toEqual(["waiting"]);
});

test("Every choice of the visa filter finds the people whose cell says so", () => {
  expect(shown({ visa: "No visa needed" })).toEqual(["none"]);
  expect(shown({ visa: "Granted" })).toContain("granted");
});

test("Only who may see passports can filter by them", () => {
  const ids = (readsPassports: boolean) =>
    allowedFilters({ ...OFFICE, readsPassports }).map(({ id }) => id);
  expect(ids(true)).toContain("passport");
  expect(ids(false)).not.toContain("passport");
});

test("Ticketing reads whether a passport came in and when it runs out, and no more of it", () => {
  const about = (reader: typeof OFFICE) =>
    allowedColumns(reader, false)
      .filter(({ label }) => label.startsWith("Passport"))
      .map(({ id }) => id);
  expect(about(TICKETING)).toEqual(["received", "exp"]);
  expect(about(OFFICE)).toEqual(["passport", "exp"]);
  expect(about(TOUR_MANAGER)).toEqual([]);
  // Both stand there without a press.
  const shownFirst = shownColumns(TICKETING, false, null, false).map(({ id }) => id);
  expect(shownFirst).toEqual(expect.arrayContaining(["received", "exp"]));
  const [came, missing] = [
    line("came", { passportStatus: "Received" }),
    line("missing", { passportStatus: "Pending" }),
  ];
  const received = allowedColumns(TICKETING, false).find(({ id }) => id === "received");
  expect([came, missing].map((one) => received?.text(one))).toEqual(["Received", "Not received"]);
});

test("The expiry filter goes by the travel day and six months after it, for who may read the date", () => {
  const ids = (reader: typeof OFFICE) => allowedFilters(reader).map(({ id }) => id);
  expect(ids(TICKETING)).toContain("expiry");
  expect(ids(OFFICE)).toContain("expiry");
  expect(ids(TOUR_MANAGER)).not.toContain("expiry");
  const lines = [
    line("enough", { passportExpiryDate: "2099-08-01", travelStartDate: "2099-01-01" }),
    line("gone", { passportExpiryDate: "2020-01-01", travelStartDate: "2099-01-01" }),
    line("nothing", { passportExpiryDate: "", travelStartDate: "2099-01-01" }),
    line("short", { passportExpiryDate: "2099-05-01", travelStartDate: "2099-01-01" }),
  ];
  const by = (expiry: string) =>
    linesOnShow(lines, {
      chosen: new Set(),
      filters: { expiry },
      search: "",
      sort: "name",
      sortsDown: false,
    }).map(({ person }) => person.fullName);
  expect(by("Cannot travel")).toEqual(["short"]);
  expect(by("Has run out")).toEqual(["gone"]);
  expect(by("Long enough")).toEqual(["enough"]);
  expect(by("Not known")).toEqual(["nothing"]);
});

test("The kind of room is a column for everybody, there from the start for who only looks", () => {
  for (const reader of [OFFICE, TICKETING, TOUR_MANAGER]) {
    const kind = allowedColumns(reader, true).find(({ id }) => id === "kind");
    expect(kind?.text(line("sure", { roomType: "Double" }))).toBe("Double");
    expect(kind?.text(line("guess", { notRecordedFields: ["roomType"], roomType: "Twin" }))).toBe(
      "Twin, not confirmed"
    );
    expect(shownColumns(reader, true, null, false).some(({ id }) => id === "kind")).toBe(
      reader !== OFFICE
    );
  }
});
