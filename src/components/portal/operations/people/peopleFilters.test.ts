import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Departure } from "@/lib/portal/tripNeeds";
import type { Person } from "../useTrip";
import {
  allowedFilters,
  linesOnShow,
  NOT_READY,
  NOT_SETTLED,
  type PersonLine,
} from "./peopleState";

const line = (id: string, person: Partial<Person>, tourManagerName = "Farah Khan"): PersonLine => ({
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
    tourManagerName,
  }),
});
const LINES = [
  line("arrival", { visaStatus: "Visa on Arrival" }),
  line("granted", {}),
  line("none", { visaRequired: false, visaStatus: "Not Required" }, ""),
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

test("Each figure of the home page has a filter that shows whom it counts as missing", () => {
  expect(shown({ visa: NOT_READY })).toEqual(["refused", "waiting"]);
  expect(shown({ visa: NOT_SETTLED })).toEqual(["waiting"]);
  expect(shown({ details: "Something missing" })).toEqual(["waiting"]);
  expect(shown({ lead: "None yet" })).toEqual(["none"]);
});

test("Every choice of the visa filter finds the people whose cell says so", () => {
  expect(shown({ visa: "No visa needed" })).toEqual(["none"]);
  expect(shown({ visa: "Granted" })).toContain("granted");
});

test("Only who may see passports or tour managers can filter by them", () => {
  const ids = (readsPassports: boolean, seesManagers: boolean) =>
    allowedFilters({ readsPassports, seesManagers }).map(({ id }) => id);
  expect(ids(true, true)).toEqual(expect.arrayContaining(["passport", "lead"]));
  expect(ids(false, false)).not.toContain("passport");
  expect(ids(false, false)).not.toContain("lead");
});
