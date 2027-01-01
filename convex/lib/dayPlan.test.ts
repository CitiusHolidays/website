import { describe, expect, test } from "bun:test";
import {
  assertPublishable,
  cleanDays,
  type DayPlanDay,
  type DayPlanStop,
  dayPlanForPack,
  dayPlanText,
  numberedDays,
  planTextWithGroups,
} from "./dayPlan";

function stop(fields: Partial<DayPlanStop> & Pick<DayPlanStop, "place">): DayPlanStop {
  return {
    endTime: null,
    id: fields.place.replace(/[^A-Za-z]/g, "") || "stop",
    mapPlace: null,
    meetingPoint: null,
    note: null,
    time: null,
    ...fields,
  };
}

function day(date: string | null, stops: DayPlanStop[] = [], title: string | null = null) {
  return { date, stops, title } satisfies DayPlanDay;
}

describe("the text the installed apps read", () => {
  test("Is one line per day, a stop per sentence, times first", () => {
    expect(
      dayPlanText([
        day("2026-12-09", [stop({ place: "Arrive Srinagar", time: "13:20" })]),
        day("2026-12-11", [
          stop({ place: "Coaches leave Srinagar", time: "08:30" }),
          stop({
            meetingPoint: "Hotel lobby.",
            note: "Carry warm clothes. Snow is likely.",
            place: "Gulmarg gondola to Kongdoori",
            time: "10:15",
          }),
          stop({ endTime: "14:30", place: "lunch in the meadow", time: "13:00" }),
          stop({ place: "St. Luke's Church" }),
        ]),
      ])
    ).toBe(
      [
        "Day 1 (2026-12-09): 13:20 Arrive Srinagar.",
        "Day 3 (2026-12-11): 08:30 Coaches leave Srinagar. 10:15 Gulmarg gondola to Kongdoori: Carry warm clothes, Snow is likely, meet at Hotel lobby. 13:00–14:30 Lunch in the meadow. St. Luke's Church.",
      ].join("\n")
    );
  });

  test("Names a day by its title only when it has no stops", () => {
    expect(
      dayPlanText([
        day("2026-12-09", [stop({ place: "Dal Lake" })], "Srinagar"),
        day("2026-12-10", [], "free day"),
      ])
    ).toBe("Day 1 (2026-12-09): Dal Lake.\nDay 2 (2026-12-10): Free day.");
  });
});

test("The Account's text puts a day's title on a line of its own before its stops, and changes no other day", () => {
  const days = [
    day("2026-12-09", [stop({ place: "Coaches leave", time: "10:00" })], "lake resort."),
    day("2026-12-10", [], "Free day"),
    day("2026-12-11", [stop({ place: "Dal Lake" })]),
  ];
  expect(dayPlanText(days, [], { withTitles: true })).toBe(
    "Day 1 (2026-12-09): Lake resort\n10:00 Coaches leave.\nDay 2 (2026-12-10): Free day.\nDay 3 (2026-12-11): Dal Lake."
  );
  expect(dayPlanText(days)).toBe(
    "Day 1 (2026-12-09): 10:00 Coaches leave.\nDay 2 (2026-12-10): Free day.\nDay 3 (2026-12-11): Dal Lake."
  );
});

test("The Arrival Pack gets the days as they are stored, each stop's time apart from its words", () => {
  expect(
    dayPlanForPack([
      day("2026-12-10", [], "Free day"),
      day(
        "2026-12-12",
        [
          stop({ place: "Doors open", time: "09:00" }),
          stop({ endTime: "13:00", place: "main session", time: "09:30" }),
          stop({ meetingPoint: "Hotel lobby", place: "Day 2 market tickets" }),
        ],
        "conference."
      ),
    ])
  ).toEqual([
    { date: "2026-12-10", day: 1, stops: [], title: "Free day" },
    {
      date: "2026-12-12",
      day: 3,
      stops: [
        { text: "Doors open.", time: "09:00" },
        { text: "Main session.", time: "09:30\u201313:00" },
        { text: "Day 2 market tickets: meet at Hotel lobby.", time: null },
      ],
      title: "Conference",
    },
  ]);
});

describe("the trip's text beside groups with their own plans", () => {
  const at = (time: string | null, place: string) => stop({ place, time });
  const plan = (days: DayPlanDay[]) => ({ content: dayPlanText(days), days });
  const group = (code: string, days: DayPlanDay[]) => ({ code, ...plan(days) });
  const trip = plan([
    day("2026-12-09", [at("08:30", "Coaches leave"), at("16:00", "Bazaar walk")]),
    day("2026-12-10", [at("10:00", "Fort")]),
  ]);

  test("A day that differs names the group at its times, in time order; the others say nothing", () => {
    const later = group("B02", [
      day("2026-12-09", [at("09:30", "Coaches leave"), at("16:00", "Bazaar walk")]),
      day("2026-12-10", [at("10:00", "Fort")]),
    ]);
    expect(planTextWithGroups(trip, [later])).toBe(
      [
        "Day 1 (2026-12-09): 08:30 Not B02: Coaches leave. 09:30 B02: Coaches leave. 16:00 Bazaar walk.",
        "Day 2 (2026-12-10): 10:00 Fort.",
      ].join("\n")
    );
    expect(planTextWithGroups(trip, [])).toBe(trip.content);
    expect(planTextWithGroups(trip, [{ code: "B02", ...trip }])).toBe(trip.content);
  });

  test("Days are matched by date, and a day only the group has gets its own line", () => {
    const shifted = group("B02", [
      day("2026-12-08", [at("18:00", "Welcome dinner")]),
      day("2026-12-10", [at("10:00", "Fort")]),
      day("2026-12-12", [], "Free day"),
    ]);
    expect(planTextWithGroups(trip, [shifted])).toBe(
      [
        "Day 1 (2026-12-08): 18:00 B02: Welcome dinner.",
        "Day 1 (2026-12-09): 08:30 Not B02: Coaches leave. 16:00 Not B02: Bazaar walk.",
        "Day 2 (2026-12-10): 10:00 Fort.",
        "Day 4 (2026-12-12): B02: Free day.",
      ].join("\n")
    );
  });

  test("Three groups: what two of them share is said once, with both names", () => {
    const early = [day("2026-12-09", [at("07:00", "Coaches leave"), at("16:00", "Bazaar walk")])];
    expect(
      planTextWithGroups(plan(trip.days.slice(0, 1)), [
        group("B01", early),
        group("B02", early),
        group("B03", [day("2026-12-09", [], "free day")]),
      ])
    ).toBe(
      "Day 1 (2026-12-09): 07:00 B01, B02: Coaches leave. 08:30 Not B01, B02, B03: Coaches leave. 16:00 Not B03: Bazaar walk. B03: Free day."
    );
  });

  test("A stop without a time never seems to belong to another group's time", () => {
    const walk = (time: string) =>
      day("2026-12-09", [at(time, "Coaches leave"), at(null, "Tea"), at(null, "Tea")]);
    expect(planTextWithGroups(plan([walk("08:30")]), [group("B02", [walk("09:30")])])).toBe(
      "Day 1 (2026-12-09): 08:30 Not B02: Coaches leave. Not B02: Tea. Not B02: Tea. 09:30 B02: Coaches leave. B02: Tea. B02: Tea."
    );
  });

  test("Without a trip plan the groups' days stand first, and what was sold says whose it is not", () => {
    const groups = [
      group("B01", [day("2026-12-10", [at("08:00", "Lake")])]),
      group("B02", [day("2026-12-09", [at("09:30", "Coaches leave")])]),
    ];
    expect(planTextWithGroups({ content: "" }, groups)).toBe(
      "Day 1 (2026-12-09): 09:30 B02: Coaches leave.\nDay 2 (2026-12-10): 08:00 B01: Lake."
    );
    // Connect's Today shows only the dated line of a day, so that line points to the text.
    const days = [
      "Day 1 (2026-12-09): 09:30 B02: Coaches leave. Not B01, B02: see the trip's text.",
      "Day 2 (2026-12-10): 08:00 B01: Lake. Not B01, B02: see the trip's text.",
    ].join("\n");
    expect(
      planTextWithGroups(
        { content: "Day 1: Arrive. Day 2-3 (10 Dec) - 08:30 Fort.\nLunch." },
        groups
      )
    ).toBe(
      `${days}\nDay 1: Not B01, B02: Arrive.\nDay 2-3 (10 Dec): Not B01, B02: 08:30 Fort.\nLunch.`
    );
    expect(planTextWithGroups({ content: "Goa, 3 nights" }, groups)).toBe(
      `Not B01, B02: Goa, 3 nights\n${days}`
    );
  });

  test("A group's plan from before day plans is named as the office's", () => {
    expect(
      planTextWithGroups(plan(trip.days.slice(1)), [{ code: "B02", content: "Day 1: 09:30 Fort." }])
    ).toBe(
      "B02 has its own plan: ask the office for it.\nDay 1 (2026-12-10): 10:00 Not B02: Fort."
    );
  });

  test("Sixty days of three groups keep one line a day, each stop named", () => {
    const long = (time: string) =>
      Array.from({ length: 60 }, (_, index) =>
        day(new Date(Date.UTC(2026, 11, 1 + index)).toISOString().slice(0, 10), [
          at(time, "A long name of a place ".repeat(6)),
        ])
      );
    const lines = planTextWithGroups(plan(long("08:30")), [
      group("B01", long("07:30")),
      group("B02", long("09:30")),
      group("B03", long("10:30")),
    ]).split("\n");
    expect(lines).toHaveLength(60);
    for (const [index, line] of lines.entries()) {
      expect(line).toMatch(
        new RegExp(
          `^Day ${index + 1} .*07:30 B01: .*08:30 Not B01, B02, B03: .*09:30 B02: .*10:30 B03: `
        )
      );
    }
  });
});

test("Days count from the first date, whatever dates are left out", () => {
  expect(
    numberedDays([day("2026-12-30"), day("2027-01-01"), day("2027-01-02")]).map((row) => row.day)
  ).toEqual([1, 3, 4]);
  expect(numberedDays([day(null), day(null)]).map((row) => row.day)).toEqual([1, 2]);
});

describe("what may be stored", () => {
  test("Spaces and empty text are tidied, and a draft may have gaps", () => {
    expect(
      cleanDays([day("", [stop({ id: "a", note: "  ", place: " Amber \n Fort ", time: "" })], " ")])
    ).toEqual([day(null, [stop({ id: "a", place: "Amber Fort" })])]);
    expect(cleanDays([day(null, [stop({ id: "a", place: "" })])])).toHaveLength(1);
  });

  test.each([
    ["a time that is not one", day(null, [stop({ place: "Fort", time: "9am" })]), "09:30"],
    [
      "an end without a start",
      day(null, [stop({ endTime: "10:00", place: "Fort" })]),
      "start time",
    ],
    ["a date that is not one", day("2026-02-30"), "valid date"],
    ["a long note", day(null, [stop({ note: "x".repeat(501), place: "Fort" })]), "up to 500"],
  ])("Refuses %s", (_, badDay, message) => {
    expect(() => cleanDays([badDay])).toThrow(message);
  });

  test("Refuses two stops with one id", () => {
    const same = stop({ id: "a", place: "Fort" });
    expect(() => cleanDays([day(null, [same]), day(null, [same])])).toThrow("same id");
  });
});

describe("what may be published", () => {
  test.each([
    ["no days", [], "at least one day"],
    ["a day with no date", [day("2026-12-09", [], "Arrive"), day(null, [], "Rest")], "Day 2"],
    ["days out of order", [day("2026-12-10", [], "B"), day("2026-12-09", [], "A")], "date order"],
    ["one date twice", [day("2026-12-09", [], "A"), day("2026-12-09", [], "B")], "date order"],
    ["a stop with no place", [day("2026-12-09", [stop({ place: "" })])], "no place"],
    ["an empty day", [day("2026-12-09", [], "A"), day("2026-12-12")], "Day 4 is empty"],
  ])("Refuses %s", (_, days, message) => {
    expect(() => assertPublishable(days)).toThrow(message);
  });

  test("Accepts a free day with only a title", () => {
    expect(() => assertPublishable([day("2026-12-09", [], "Free day")])).not.toThrow();
  });
});
