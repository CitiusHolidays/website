import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Departure } from "@/lib/portal/tripNeeds";
import type { Person } from "../useTrip";
import { allowedFilters, linesOnShow, NOT_SETTLED, type PersonLine } from "./peopleState";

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
  const ids = (readsPassports: boolean) => allowedFilters({ readsPassports }).map(({ id }) => id);
  expect(ids(true)).toContain("passport");
  expect(ids(false)).not.toContain("passport");
});
