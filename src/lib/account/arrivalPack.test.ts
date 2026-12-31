import { describe, expect, test } from "bun:test";
import { type DayPlanDay, dayPlanText } from "../../../convex/lib/dayPlan";
import { isTripOver, packForBooking, packForConfirmedTrip } from "./arrivalPack";
import { renderArrivalPack } from "./arrivalPackDocument";

const BARE_DATE = /2027-\d/;
const NOW = Date.parse("2026-12-31T08:00:00Z");
const DATES = { travelEndDate: "2027-02-12", travelStartDate: "2027-02-09" };
const packOf = (content: string) =>
  packForConfirmedTrip(
    { destination: "Srinagar", itinerary: { content, title: "Plan" }, ...DATES },
    NOW
  );
const headings = (content: string) =>
  packOf(content)?.days.map(({ day, title }) => `${day} | ${title}`);
const stop = (place: string, time: string | null): DayPlanDay["stops"][number] => ({
  endTime: null,
  id: place,
  mapPlace: null,
  meetingPoint: null,
  note: null,
  place,
  time,
});

describe("Days of an Arrival Pack from the office's plan", () => {
  test("The staff editor's text shows its dates as people write them, never bare", () => {
    const content = dayPlanText([
      { date: "2027-02-09", stops: [], title: "Dal Lake" },
      {
        date: "2027-02-10",
        stops: [stop("Mughal gardens", "09:00"), stop("Old city", "14:30")],
        title: "Gardens",
      },
      { date: "2027-02-12", stops: [stop("Fly home", null)], title: null },
    ]);
    const pack = packOf(content);
    expect(pack?.days).toEqual([
      { date: "9 February 2027", day: "Day 1", details: [], text: "", title: "Dal Lake" },
      {
        date: "10 February 2027",
        day: "Day 2",
        details: [],
        text: "09:00 Mughal gardens. 14:30 Old city.",
        title: "",
      },
      { date: "12 February 2027", day: "Day 4", details: [], text: "", title: "Fly home" },
    ]);
    const file = pack ? renderArrivalPack(pack, NOW) : "";
    expect(file).toContain("9 February 2027");
    expect(file).not.toMatch(BARE_DATE);
  });

  test("A day with a title and stops keeps both", () => {
    const days = [
      { date: "2027-02-09", stops: [stop("Coaches leave", "10:00")], title: "Lake resort" },
    ];
    expect(packOf(dayPlanText(days, [], { withTitles: true }))?.days).toEqual([
      {
        date: "9 February 2027",
        day: "Day 1",
        details: [],
        text: "10:00 Coaches leave.",
        title: "Lake resort",
      },
    ]);
  });

  test.each([
    ["Day 1-2: Srinagar\nDay 3: Home", ["Day 1-2 | Srinagar", "Day 3 | Home"]],
    ["Day 1 - 2: Srinagar", ["Day 1 - 2 | Srinagar"]],
    ["Day 1–2 (9 Feb) - Srinagar", ["Day 1–2 | Srinagar"]],
    ["Day 1 & 2: Leh\nDay 3 and 4 - Nubra", ["Day 1 & 2 | Leh", "Day 3 and 4 | Nubra"]],
    ["Day 1 to 3: Leh", ["Day 1 to 3 | Leh"]],
    ["Days 1-3: Leh. Days 4 & 5: Nubra", ["Days 1-3 | Leh", "Days 4 & 5 | Nubra"]],
    ["Day 1 to 3 star hotel", ["Day 1 | to 3 star hotel"]],
    ["Day 1 arrival", ["Day 1 | arrival"]],
    ["Day 1 - 2 nights by the lake", ["Day 1 | 2 nights by the lake"]],
    ["Day 1: Arrive. Day 2: Fort.", ["Day 1 | Arrive", "Day 2 | Fort"]],
  ])("Reads the headings of %j", (content, expected) => {
    expect(headings(content)).toEqual(expected);
  });

  test("Keeps a date or a note in brackets apart, and the lines under a day", () => {
    expect(
      packOf("Day 1 (9 Feb): Srinagar\nBring a coat.\nDay 2 (free morning): Fort")?.days
    ).toEqual([
      { date: "9 Feb", day: "Day 1", details: [], text: "Bring a coat.", title: "Srinagar" },
      { date: "", day: "Day 2", details: ["free morning"], text: "", title: "Fort" },
    ]);
  });
});

describe("The Arrival Pack file", () => {
  const fileOf = (content: string, title = "Plan") => {
    const pack = packForConfirmedTrip(
      { destination: "Leh & <Nubra>", itinerary: { content, title }, ...DATES },
      NOW
    );
    return pack ? renderArrivalPack(pack, NOW) : "";
  };

  test("Carries everything it shows and runs nothing, so it opens with no internet", () => {
    const file = fileOf("Day 1: Arrive");
    const addresses = [...file.matchAll(/(?:src|href)="([^"]{5})|url\(([^)]{5})/g)];
    expect(new Set(addresses.map(([, link, asset]) => link ?? asset))).toEqual(
      new Set(["data:", "tel:+"])
    );
    expect(file).not.toContain("<script");
    expect(file).toContain("default-src 'none'");
  });

  test("Writes what the office typed as words, never as page code", () => {
    const file = fileOf('Day 1: <img src=x onerror="a()">', "<b>Plan</b>");
    expect(file).toContain("Leh &amp; &lt;Nubra&gt;");
    expect(file).toContain("&lt;img src=x onerror=&quot;a()&quot;&gt;");
    expect(file).not.toContain("<b>Plan");
  });

  test("Gives each stop with a time its own line, and other words theirs", () => {
    expect(fileOf("Day 1: 09:00 Old city. 14:30 - 16:00 Fort.\nCarry water.")).toContain(
      '<ul class="stops"><li><b>09:00</b><span>Old city.</span></li><li><b>14:30 - 16:00</b><span>Fort.</span></li></ul><p>Carry water.</p>'
    );
  });

  test("Starts a new line for a stop with an end time, as the staff editor writes it, and after a danda", () => {
    const days = [
      {
        date: "2027-02-09",
        stops: [
          stop("Doors open", "09:00"),
          { ...stop("Main session", "09:30"), endTime: "13:00" },
        ],
        title: null,
      },
    ];
    expect(fileOf(dayPlanText(days))).toContain(
      "<li><b>09:00</b><span>Doors open.</span></li><li><b>09:30\u201313:00</b><span>Main session.</span></li>"
    );
    expect(fileOf("Day 1: 16:00 मिलें। 19:30 भोजन।")).toContain("<li><b>19:30</b>");
  });

  test("Lays all days of one trip out alike on a phone, dated or not", () => {
    expect(fileOf("Day 1 (2027-02-09): Leh\nDay 2: Home")).toContain('<ol class="rows stacked">');
    expect(fileOf("Day 1: Leh\nDay 2: Home")).toContain('<ol class="rows">');
  });

  test("Puts every day's date in one place, under the day, with a title or only times", () => {
    const file = fileOf("Day 1 (2027-02-09): Lake\nDay 2 (2027-02-10): 09:00 Fort. 11:00 Tea.");
    expect(file).toContain(
      '<p class="num"><span class="aloud">Day </span>1</p><p class="quiet">9 February 2027</p></div><div class="what"><h3>Lake</h3>'
    );
    expect(file).toContain(
      '<h3 class="num"><span class="aloud">Day </span>2</h3><p class="quiet">10 February 2027</p></div><div class="what"><ul class="stops">'
    );
  });

  test("Shows a run of days in one piece, and a day that has a name and no number as words", () => {
    const file = fileOf("Day 1 - 3: Leh");
    expect(file).toContain('<p class="num range"><span class="aloud">Day </span>1\u20133</p>');
    const booked = packForBooking({
      booking: { status: "confirmed", travelers: 1 },
      category: "upcoming",
      trip: {
        endDate: "2027-02-10",
        itinerary: [
          {
            accommodation: "",
            day: "Arrival",
            desc: "",
            location: "",
            meals: "",
            title: "Check in",
          },
        ],
        name: "Trip",
        startDate: "2027-02-09",
      },
    });
    expect(booked && renderArrivalPack(booked, NOW)).toContain('<p class="num name">Arrival</p>');
  });

  test("Sets a Hindi title without tight letters, which would break its top line", () => {
    expect(fileOf("Day 1: आगमन", "केदारनाथ यात्रा")).toContain(
      '<h1 class="indian">केदारनाथ यात्रा</h1>'
    );
  });

  test("Keeps a plan written as one text whole", () => {
    const file = fileOf("We meet at 9.\n\nThen lunch.");
    expect(file).toContain('<div class="plan-text">We meet at 9.\n\nThen lunch.</div>');
    expect(file).not.toContain('<ol class="rows');
  });

  test("Shows all of thirty days, and no heading for hotels or flights there are none of", () => {
    const file = fileOf(Array.from({ length: 30 }, (_, n) => `Day ${n + 1}: Stop`).join("\n"));
    expect(file.match(/<p class="num"><span class="aloud">Day /g)).toHaveLength(30);
    expect(file).not.toContain("Hotels");
    expect(file).not.toContain("Flights");
  });
});

test("A trip is over from the day after its last, in India", () => {
  expect(isTripOver(DATES, Date.parse("2027-02-12T18:00:00Z"))).toBe(false);
  expect(isTripOver(DATES, Date.parse("2027-02-12T19:00:00Z"))).toBe(true);
  expect(isTripOver({ ...DATES, travelEndDate: "" }, Date.parse("2027-02-09T19:00:00Z"))).toBe(
    true
  );
});
