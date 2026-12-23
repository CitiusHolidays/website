import { describe, expect, test } from "bun:test";
import type { DayPlanStop } from "@convex/lib/dayPlan";
import {
  addDay,
  addStop,
  changeDay,
  clockText,
  copyStop,
  moveStop,
  moveToStart,
  outOfOrder,
  type Plan,
  planDays,
  planFromDates,
  planFromDays,
  planProblems,
  settleStop,
  sortDay,
} from "./planEdits";

const stop = (id: string, time: string | null = null): DayPlanStop => ({
  endTime: null,
  id,
  mapPlace: null,
  meetingPoint: null,
  note: null,
  place: id,
  time,
});

const KASHMIR: Plan = {
  days: [
    { date: "2027-01-15", key: "d2", stops: [stop("conference", "09:30")], title: null },
    {
      date: "2027-01-16",
      key: "d3",
      stops: [stop("coaches", "08:30"), stop("gondola", "10:15"), stop("lunch", "13:00")],
      title: "Gulmarg",
    },
    { date: "2027-01-17", key: "d4", stops: [], title: "Free day" },
  ],
  title: "Kashmir",
};

/** "coaches 08:30, lunch 13:00", the stops of one day in their order. */
const read = (plan: Plan, key: string) =>
  (plan.days.find((day) => day.key === key)?.stops ?? [])
    .map(({ id, time }) => `${id} ${time ?? "-"}`)
    .join(", ");

describe("times as people type them", () => {
  test.each([
    ["8", "08:00"],
    ["830", "08:30"],
    ["0830", "08:30"],
    ["8.30", "08:30"],
    ["8:30 am", "08:30"],
    ["8:30pm", "20:30"],
    ["12 am", "00:00"],
    ["12:15 pm", "12:15"],
    ["", ""],
    ["24:00", null],
    ["9:60", null],
    ["13 pm", null],
    ["8:3", null],
    ["morning", null],
  ])("%p is %p", (typed, clock) => expect(clockText(typed)).toBe(clock));

  test("they are sent as clock times, and what cannot be sent names its field", () => {
    const plan: Plan = {
      ...KASHMIR,
      days: [{ ...KASHMIR.days[0], stops: [{ ...stop("a", "830"), endTime: "9.15" }] }],
    };
    expect(planDays(plan)[0].stops[0]).toMatchObject({ endTime: "09:15", time: "08:30" });
    expect(planDays(plan)[0]).not.toHaveProperty("key");
    const wrong = [{ ...stop("a"), endTime: "10:00" }, { ...stop("b", "8:3") }];
    expect(planProblems({ ...plan, days: [{ ...plan.days[0], stops: wrong }] })).toEqual([
      { field: "time", message: "Add a start time as well", stopId: "a" },
      { field: "time", message: "Write the time as 09:30", stopId: "b" },
    ]);
  });
});

describe("days", () => {
  test("come from the travel dates, across a month's end, or not at all", () => {
    const dates = (start: string | null, end: string | null) =>
      planFromDates(start, end).days.map(({ date }) => date);
    expect(dates("2027-02-27", "2027-03-02")).toEqual([
      "2027-02-27",
      "2027-02-28",
      "2027-03-01",
      "2027-03-02",
    ]);
    expect(dates("2027-02-27", null)).toEqual(["2027-02-27"]);
    expect(dates(null, "2027-03-02")).toEqual([]);
    expect(dates("2027-01-01", "2028-01-01")).toHaveLength(60);
  });

  test("a new one follows the last date; one given another date takes its place", () => {
    const { dayKey, plan } = addDay(KASHMIR);
    expect(plan.days.at(-1)).toMatchObject({ date: "2027-01-18", key: dayKey });
    const moved = changeDay(plan, dayKey, { date: "2027-01-14" });
    expect(moved.days.map(({ date }) => date)).toEqual([
      "2027-01-14",
      "2027-01-15",
      "2027-01-16",
      "2027-01-17",
    ]);
  });
});

test("a plan copied for people who travel later keeps its days apart", () => {
  const gap = { ...KASHMIR, days: KASHMIR.days.filter(({ key }) => key !== "d3") };
  expect(moveToStart(gap, "2027-01-30").days.map(({ date }) => date)).toEqual([
    "2027-01-30",
    "2027-02-01",
  ]);
  expect(moveToStart(KASHMIR, "2027-01-15")).toBe(KASHMIR);
  expect(moveToStart(KASHMIR, null)).toBe(KASHMIR);
});

describe("moving a stop", () => {
  test("by hand it stays where it was put, keeps its time and is the one out of order", () => {
    const plan = moveStop(KASHMIR, "conference", "d3", 2);
    expect(read(plan, "d3")).toBe("coaches 08:30, gondola 10:15, conference 09:30, lunch 13:00");
    expect(read(plan, "d2")).toBe("");
    expect([...outOfOrder(plan.days[1].stops)]).toHaveLength(1);
    expect(read(sortDay(plan, "d3"), "d3")).toBe(
      "coaches 08:30, conference 09:30, gondola 10:15, lunch 13:00"
    );
  });

  test("from the menu it goes where its time puts it", () => {
    expect(read(moveStop(KASHMIR, "conference", "d3"), "d3")).toBe(
      "coaches 08:30, conference 09:30, gondola 10:15, lunch 13:00"
    );
  });

  test("within its day it can go first or last", () => {
    expect(read(moveStop(KASHMIR, "lunch", "d3", 0), "d3")).toBe(
      "lunch 13:00, coaches 08:30, gondola 10:15"
    );
    expect(read(moveStop(KASHMIR, "coaches", "d3", 2), "d3")).toBe(
      "gondola 10:15, lunch 13:00, coaches 08:30"
    );
  });

  test("to where it already is, or to a day that went, it changes nothing", () => {
    expect(moveStop(KASHMIR, "gondola", "d3", 1)).toBe(KASHMIR);
    expect(moveStop(KASHMIR, "gondola", "gone")).toBe(KASHMIR);
  });

  test("a copy is another stop with the same words", () => {
    const { plan, stopId } = copyStop(KASHMIR, "gondola", "d4");
    expect(stopId).not.toBe("gondola");
    expect(plan.days[2].stops).toEqual([{ ...stop("gondola", "10:15"), id: stopId }]);
    expect(read(plan, "d3")).toBe(read(KASHMIR, "d3"));
  });
});

describe("a stop given another time", () => {
  const withTime = (plan: Plan, id: string, time: string): Plan => ({
    ...plan,
    days: plan.days.map((day) => ({
      ...day,
      stops: day.stops.map((entry) => (entry.id === id ? { ...entry, time } : entry)),
    })),
  });

  test("takes its place once the person is done with it", () => {
    expect(read(settleStop(withTime(KASHMIR, "coaches", "11"), "coaches"), "d3")).toBe(
      "gondola 10:15, coaches 11, lunch 13:00"
    );
  });

  test("stays in a day whose other stops were put out of order", () => {
    const mixed = moveStop(KASHMIR, "lunch", "d3", 0);
    const changed = withTime(mixed, "coaches", "14:00");
    const { plan } = addStop(changed, "d3");
    expect(settleStop(plan, "gondola")).not.toBe(changed);
    const twice = moveStop(withTime(KASHMIR, "coaches", "15:00"), "lunch", "d3", 1);
    expect(settleStop(twice, "gondola")).toBe(twice);
  });
});

test("a stop without a time stays behind the one it followed when its day is sorted", () => {
  const plan = planFromDays({
    days: [
      {
        date: null,
        stops: [stop("lunch", "13:00"), stop("photo"), stop("coaches", "08:30")],
        title: null,
      },
    ],
    title: "",
  });
  const [{ key }] = plan.days;
  expect(read(sortDay(plan, key), key)).toBe("coaches 08:30, lunch 13:00, photo -");
});
