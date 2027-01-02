import { expect, test } from "bun:test";
import type { DayPlanStop } from "@convex/lib/dayPlan";
import { dayPlanChanges } from "@convex/lib/dayPlanChanges";
import { fromAny } from "@total-typescript/shoehorn";
import { dayPlanHref } from "./dayPlanAddress";
import type { ServerPlan } from "./planDesk";
import { peopleWho, planMarks, readersOf } from "./planWords";

const stop = (id: string, time: string): DayPlanStop => ({
  endTime: null,
  id,
  mapPlace: null,
  meetingPoint: null,
  note: null,
  place: id,
  time,
});
const day = (date: string, ...stops: DayPlanStop[]) => ({ date, stops, title: null });

test("each day says how many things on it differ, and each stop how", () => {
  const before = [
    day("2027-01-14", stop("land", "13:20")),
    day("2027-01-15", stop("lake", "09:00")),
  ];
  const after = [
    day("2027-01-14", stop("land", "14:20"), stop("dinner", "20:00")),
    day("2027-01-15", stop("lake", "09:00")),
  ];
  const { days, stops } = planMarks(
    dayPlanChanges({ days: before, title: "" }, { days: after, title: "" }),
    "published"
  );
  expect([...days]).toEqual([[1, 2]]);
  expect([...stops.keys()].sort()).toEqual(["dinner", "land"]);
});

interface PlanWords {
  groupCode?: string;
  published?: { version: number } | null;
  readerCount?: number;
  travelBatchId?: string;
  travellerCount?: number;
}
const plan = (over: PlanWords) =>
  fromAny<ServerPlan, PlanWords>({ published: null, readerCount: 0, ...over });
const group = (groupCode: string, travellerCount: number, published = false) =>
  plan({
    groupCode,
    published: published ? { version: 1 } : null,
    travelBatchId: groupCode,
    travellerCount,
  });

test("a plan names the people who read it", () => {
  const [own, other] = [group("SRI-A", 90, true), group("SRI-B", 30)];
  const trip = plan({ readerCount: 30 });
  const plans = [trip, own, other];
  expect(readersOf(own, plans)).toBe("90 people in SRI-A");
  expect(readersOf(trip, plans)).toBe("30 people in SRI-B");
  expect(readersOf(plan({ readerCount: 31 }), plans)).toBe("31 people not in SRI-A");
  expect(readersOf(plan({ readerCount: 120 }), [trip, other])).toBe("120 people");
  expect(peopleWho(group("SRI-C", 1), plans, "it")).toBe("1 person in SRI-C reads it");
  expect(peopleWho(group("SRI-C", 0), plans, "it")).toBe("nobody reads it");
});

test("the address of a plan opens that group and that view", () => {
  const read = (address: string) => {
    const { pathname, searchParams } = new URL(address, "https://citius.test");
    return [pathname, searchParams.get("group"), searchParams.get("view")];
  };
  const page = "/portal/job-cards/job-1";
  expect(read(dayPlanHref("job-1"))).toEqual([page, null, null]);
  expect(read(dayPlanHref("job-1", { group: "a", view: "board" }))).toEqual([page, "a", "board"]);
  expect(read(dayPlanHref("job-1", { view: "board" }))).toEqual([page, null, "board"]);
});
