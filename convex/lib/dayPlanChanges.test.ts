import { describe, expect, test } from "bun:test";
import type { DayPlanDay, DayPlanStop } from "./dayPlan";
import {
  type DayPlanChange,
  dayPlanChanges,
  type PlacedDay,
  type PlacedStop,
  publishedPlanTitle,
} from "./dayPlanChanges";

function stop(id: string, time: string | null = null, more: Partial<DayPlanStop> = {}) {
  return {
    endTime: null,
    id,
    mapPlace: null,
    meetingPoint: null,
    note: null,
    place: id,
    time,
    ...more,
  } satisfies DayPlanStop;
}

function day(date: string | null, stops: DayPlanStop[] = [], title: string | null = null) {
  return { date, stops, title } satisfies DayPlanDay;
}

const KASHMIR = [
  day("2027-01-14", [stop("land", "13:20"), stop("dinner", "20:00")], "Arrive"),
  day("2027-01-15", [stop("houseboat", "09:00"), stop("gardens", "15:00")], "Srinagar"),
  day("2027-01-16", [stop("coaches", "08:30"), stop("gondola", "10:15"), stop("lunch", "13:00")]),
  day("2027-01-17", [stop("shikara", "10:00")]),
];

const changes = (after: readonly DayPlanDay[], before: readonly DayPlanDay[] = KASHMIR) =>
  dayPlanChanges({ days: before, title: "Kashmir" }, { days: after, title: "Kashmir" });

const stopWords = (side: PlacedStop | null) =>
  side ? `${side.stop.time ?? ""} ${side.stop.id} on day ${side.day}`.trim() : "none";
const dayWords = (side: PlacedDay | null) =>
  side ? `day ${side.day} ${side.date ?? "undated"}` : "none";

function words(change: DayPlanChange) {
  const fields = "fields" in change ? ` [${change.fields.join(", ")}]` : "";
  const said = `${change.of} ${change.kind}${fields}`;
  switch (change.of) {
    case "title":
      return `${said}: ${change.before} > ${change.after}`;
    case "day":
      return `${said}: ${dayWords(change.before)} > ${dayWords(change.after)}`;
    default:
      return `${said}: ${stopWords(change.before)} > ${stopWords(change.after)}`;
  }
}

function edited(edit: (days: DayPlanDay[]) => void) {
  const days = structuredClone(KASHMIR);
  edit(days);
  return changes(days).map(words);
}

describe("what a draft changes", () => {
  test("Is nothing for the same plan", () => {
    expect(changes(structuredClone(KASHMIR))).toEqual([]);
  });

  test("Is the three things of an ordinary correction, each before and after", () => {
    expect(
      edited((days) => {
        days[1].stops[1].time = "14:30";
        days[2].stops[0].time = "08:00";
        days[3].stops.push(stop("market", "17:00"));
      })
    ).toEqual([
      "stop changed [time]: 15:00 gardens on day 2 > 14:30 gardens on day 2",
      "stop changed [time]: 08:30 coaches on day 3 > 08:00 coaches on day 3",
      "stop added: none > 17:00 market on day 4",
    ]);
  });

  test("Is one thing per stop, however many of its details changed", () => {
    expect(
      edited((days) => {
        Object.assign(days[1].stops[0], { mapPlace: "Dal Lake", note: "Shoes off", time: "09:30" });
      })
    ).toEqual([
      "stop changed [time, mapPlace, note]: 09:00 houseboat on day 2 > 09:30 houseboat on day 2",
    ]);
  });

  test("A stop taken out is listed after what is left of its day", () => {
    expect(
      edited((days) => {
        days[2].stops.splice(0, 1);
        days[2].stops[0].time = "10:30";
      })
    ).toEqual([
      "stop changed [time]: 10:15 gondola on day 3 > 10:30 gondola on day 3",
      "stop removed: 08:30 coaches on day 3 > none",
    ]);
  });

  test("A stop on another day has moved, with what else changed on it", () => {
    expect(
      edited((days) => {
        const [shikara] = days[3].stops.splice(0, 1);
        days[1].stops.push({ ...shikara, time: "17:00" });
      })
    ).toEqual(["stop moved [time]: 10:00 shikara on day 4 > 17:00 shikara on day 2"]);
  });

  test("In a new order only the stop that moved is named", () => {
    expect(
      edited((days) => {
        const { stops } = days[2];
        stops.push(...stops.splice(0, 1));
      })
    ).toEqual(["stop moved []: 08:30 coaches on day 3 > 08:30 coaches on day 3"]);
  });

  test("Of two stops that changed places, the one that changed anyway has moved", () => {
    const swapped = (noted: number) =>
      edited((days) => {
        const { stops } = days[2];
        stops[noted].note = "Bring gloves";
        stops.splice(0, 2, stops[1], stops[0]);
      });
    expect(swapped(0)).toEqual([
      "stop moved [note]: 08:30 coaches on day 3 > 08:30 coaches on day 3",
    ]);
    expect(swapped(1)).toEqual([
      "stop moved [note]: 10:15 gondola on day 3 > 10:15 gondola on day 3",
    ]);
  });

  test("A stop that a new time puts elsewhere in its day has only another time", () => {
    expect(
      edited((days) => {
        const [first] = days[2].stops.splice(0, 1);
        days[2].stops.push({ ...first, time: "16:00" });
      })
    ).toEqual(["stop changed [time]: 08:30 coaches on day 3 > 16:00 coaches on day 3"]);
  });

  test("The plan's title and a day's title are changes of their own", () => {
    const days = structuredClone(KASHMIR);
    days[1].title = "Lakes and gardens";
    expect(
      dayPlanChanges({ days: KASHMIR, title: "Kashmir" }, { days, title: "Kashmir in snow" }).map(
        words
      )
    ).toEqual([
      "title changed: Kashmir > Kashmir in snow",
      "day changed [title]: day 2 2027-01-15 > day 2 2027-01-15",
    ]);
  });
});

describe("days", () => {
  test("A new day is one change, with the stops that came with it", () => {
    const after = [...KASHMIR, day("2027-01-18", [stop("fly", "11:00"), stop("lunch-box")])];
    const [change, ...others] = changes(after);
    expect(others).toEqual([]);
    expect(change).toEqual({
      after: {
        date: "2027-01-18",
        day: 5,
        stops: [stop("fly", "11:00"), stop("lunch-box")],
        title: null,
      },
      before: null,
      kind: "added",
      of: "day",
    });
  });

  test("A removed day is one change and stands where it was", () => {
    expect(
      edited((days) => {
        days[0].stops[0].time = "14:00";
        days[2].stops[0].time = "08:00";
        days.splice(1, 1);
      })
    ).toEqual([
      "stop changed [time]: 13:20 land on day 1 > 14:00 land on day 1",
      "day removed: day 2 2027-01-15 > none",
      "stop changed [time]: 08:30 coaches on day 3 > 08:00 coaches on day 3",
    ]);
  });

  test("Stops saved from a removed day have moved; the rest went with the day", () => {
    const days = structuredClone(KASHMIR);
    const [removed] = days.splice(1, 1);
    days[1].stops.unshift(removed.stops[0]);
    const found = changes(days);
    expect(found.map(words)).toEqual([
      "day removed: day 2 2027-01-15 > none",
      "stop moved []: 09:00 houseboat on day 2 > 09:00 houseboat on day 3",
    ]);
    expect(found[0].of === "day" && found[0].before?.stops.map(({ id }) => id)).toEqual([
      "gardens",
    ]);
  });

  test("A trip that starts a day later changes the date of each day, not every stop", () => {
    expect(
      changes(KASHMIR.map((old, index) => ({ ...old, date: `2027-01-${15 + index}` }))).map(words)
    ).toEqual([
      "day changed [date]: day 1 2027-01-14 > day 1 2027-01-15",
      "day changed [date]: day 2 2027-01-15 > day 2 2027-01-16",
      "day changed [date]: day 3 2027-01-16 > day 3 2027-01-17",
      "day changed [date]: day 4 2027-01-17 > day 4 2027-01-18",
    ]);
  });

  test("A day that only got another number has not changed", () => {
    expect(
      edited((days) => {
        days.splice(0, 1);
      })
    ).toEqual(["day removed: day 1 2027-01-14 > none"]);
  });

  test("Days without dates are matched by their stops, then by their place", () => {
    const undated = [day(null, [stop("land")]), day(null, [stop("houseboat")]), day(null)];
    const after = [day(null, [stop("land")]), day(null), day(null, [stop("houseboat")])];
    expect(changes(undated, undated)).toEqual([]);
    expect(changes(after, undated).map(words)).toEqual([
      "stop moved []: houseboat on day 2 > houseboat on day 3",
    ]);
  });

  test("A new day in the place of one that moved up is new, not the same day twice", () => {
    const [first, second] = [day("2027-01-14", [stop("land")]), day("2027-01-15", [stop("boat")])];
    expect(changes([second, day(null, [stop("market")])], [first, second]).map(words)).toEqual([
      "day removed: day 1 2027-01-14 > none",
      "day added: none > day 2 undated",
    ]);
  });

  test("From nothing, every day is new; to nothing, every day is gone", () => {
    expect(changes(KASHMIR, []).map(({ kind, of }) => `${of} ${kind}`)).toEqual(
      KASHMIR.map(() => "day added")
    );
    expect(changes([], KASHMIR).map(({ kind, of }) => `${of} ${kind}`)).toEqual(
      KASHMIR.map(() => "day removed")
    );
  });
});

describe("any edit", () => {
  // Every stop of both plans must be accounted for: unchanged, or in exactly one entry.
  test("Names each stop at most once and misses none", () => {
    let seed = 7;
    const next = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    for (let round = 0; round < 300; round += 1) {
      const days = structuredClone(KASHMIR);
      for (let edits = 0; edits <= next(6); edits += 1) {
        const from = days[next(days.length)];
        const to = days[next(days.length)];
        const [taken] = from.stops.splice(next(4), 1);
        if (taken && next(4) > 0) {
          to.stops.splice(next(4), 0, next(2) ? taken : { ...taken, time: "06:00" });
        }
        to.stops.splice(next(3), 0, stop(`new-${round}-${edits}`));
        if (days.length > 1 && next(5) === 0) {
          days.splice(next(days.length), 1);
        }
      }
      const found = changes(days);
      const named = found.flatMap((change) => {
        if (change.of === "stop") {
          return [(change.after ?? change.before)?.stop.id];
        }
        return change.of === "day"
          ? [...(change.before?.stops ?? []), ...(change.after?.stops ?? [])].map(({ id }) => id)
          : [];
      });
      const ids = (plan: readonly DayPlanDay[]) =>
        new Set(plan.flatMap(({ stops }) => stops.map(({ id }) => id)));
      const [old, now] = [ids(KASHMIR), ids(days)];
      const cameOrWent = [...old.symmetricDifference(now)];
      expect(new Set(named).size).toBe(named.length);
      expect(cameOrWent.filter((id) => !named.includes(id))).toEqual([]);
    }
  });
});

test("A plan with no title of its own is published under the trip's destination or client", () => {
  const job = { clientName: "Himgiri Cements", destination: "Srinagar" };
  expect(publishedPlanTitle("Kashmir", job)).toBe("Kashmir");
  expect(publishedPlanTitle("", job)).toBe("Srinagar");
  expect(publishedPlanTitle("", { clientName: "Himgiri Cements" })).toBe("Himgiri Cements");
});
