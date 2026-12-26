import { describe, expect, test } from "bun:test";
import { personInitials, shortDestination, shortPersonName, shortTravelDates } from "./shortText";

const TODAY = "2026-12-23";
const dates = (start?: string | null, end?: string | null, today = TODAY) =>
  shortTravelDates(start, end, today)?.short;

describe("Short travel dates", () => {
  test("Names a month once, and both when the trip crosses one", () => {
    expect(shortTravelDates("2027-02-20", "2027-02-25", TODAY)).toEqual({
      full: "20/02/2027 – 25/02/2027",
      short: "20 – 25 Feb",
    });
    expect(dates("2027-06-29", "2027-07-04")).toBe("29 Jun – 4 Jul");
    // A year apart, so the years have to tell the two days from each other.
    expect(dates("2027-02-20", "2028-02-20")).toBe("20 Feb 2027 – 20 Feb 2028");
  });

  test("Writes a trip of one day, and a start without an end, as one day", () => {
    expect(dates("2027-02-20", "2027-02-20")).toBe("20 Feb");
    expect(shortTravelDates("2027-02-20", null, TODAY)).toEqual({
      full: "20/02/2027",
      short: "20 Feb",
    });
  });

  test("Adds the year once the trip is over, not on its last day", () => {
    expect(dates("2026-12-18", "2026-12-23")).toBe("18 – 23 Dec");
    expect(dates("2026-12-18", "2026-12-22")).toBe("18 – 22 Dec 2026");
    expect(dates("2026-12-22")).toBe("22 Dec 2026");
    expect(dates("2025-12-29", "2026-01-03")).toBe("29 Dec 2025 – 3 Jan 2026");
  });

  test("Adds the year to a start more than eleven months away", () => {
    expect(dates("2027-11-23", "2027-11-25")).toBe("23 – 25 Nov");
    expect(dates("2027-11-24", "2027-11-25")).toBe("24 – 25 Nov 2027");
    expect(dates("2028-02-20", "2028-02-25")).toBe("20 – 25 Feb 2028");
    expect(dates("2027-12-29", "2028-01-03")).toBe("29 Dec 2027 – 3 Jan 2028");
    expect(dates("2026-12-29", "2027-01-03")).toBe("29 Dec – 3 Jan");
  });

  test("Counts eleven months to the end of a shorter month, and knows 29 February", () => {
    expect(dates("2027-02-28", null, "2026-03-31")).toBe("28 Feb");
    expect(dates("2027-03-01", null, "2026-03-31")).toBe("1 Mar 2027");
    expect(dates("2028-02-29", "2028-03-02", "2027-12-01")).toBe("29 Feb – 2 Mar");
    expect(dates("2028-02-29", null, "2027-03-29")).toBe("29 Feb");
    expect(dates("2028-02-29", null, "2027-03-28")).toBe("29 Feb 2028");
  });

  test("Keeps what it cannot read as it is stored", () => {
    const stored = { full: "03/04/2027 – 08/04/2027", short: "03/04/2027 – 08/04/2027" };
    expect(shortTravelDates("03/04/2027", "08/04/2027", TODAY)).toEqual(stored);
    expect(dates("Mid May", null)).toBe("Mid May");
    expect(dates("2027-02-20", "tbc")).toBe("20/02/2027 – tbc");
    expect(dates("2027-02-31", null)).toBe("2027-02-31");
  });

  test("Shows an end before its start in full", () => {
    expect(dates("2027-02-25", "2027-02-20")).toBe("25/02/2027 – 20/02/2027");
  });

  test("Reads the day of a stored timestamp and never moves it", () => {
    expect(dates("2027-02-20T23:30:00.000Z", "2027-02-25T00:00:00+05:30")).toBe("20 – 25 Feb");
  });

  test("Is nothing without a start, and names the year without a usable today", () => {
    for (const start of [undefined, null, "", "  "]) {
      expect(shortTravelDates(start, "2027-02-25", TODAY)).toBeNull();
    }
    expect(dates("2027-02-20", "2027-02-25", "")).toBe("20 – 25 Feb 2027");
  });
});

describe("Short destinations", () => {
  test.each([
    ["Kochi, Munnar & Kumarakom, Kerala", "Kochi +2"],
    ["Kochi, Munnar and Kumarakom, Kerala", "Kochi +2"],
    ["  Kochi ,Munnar&Kumarakom ,  Kerala, ", "Kochi +2"],
    ["Srinagar & Gulmarg, Jammu & Kashmir", "Srinagar +1"],
    ["Port Blair & Havelock, Andaman and Nicobar Islands", "Port Blair +1"],
    ["Paris, Rome, and Vienna", "Paris +2"],
    ["Bangkok (3N), Pattaya (2N), Phuket", "Bangkok +2"],
  ])("%s is %s", (value, short) => {
    expect(shortDestination(value).short).toBe(short);
  });

  test.each([
    ["a country", "Hanoi & Ha Long Bay, Vietnam", "Hanoi +2"],
    ["a state no list was closed before", "Mumbai, Delhi, Rajasthan", "Mumbai +2"],
    ["a state joined to the others", "Mumbai, Delhi & Rajasthan", "Mumbai +2"],
    ["a second state", "Kerala, Mumbai & Pune, Rajasthan", "Kerala +3"],
    ["a joined name, which closes no list", "Leh, Jammu & Kashmir, Punjab", "Leh +2"],
    ["Goa, where people travel to", "Mumbai & Pune, Goa", "Mumbai +2"],
    ["a comma before the closing word", "Kochi, Munnar, and Kerala", "Kochi +2"],
  ])("Counts %s", (_what, value, short) => {
    expect(shortDestination(value).short).toBe(short);
  });

  test.each([
    "Goa",
    "Kochi, Kerala",
    "Almaty, Kazakhstan",
    "Singapore, Malaysia",
    "Dubai, Maldives",
    "Bangkok, Vietnam",
    "Vietnam, Cambodia",
    "Singapore & Malaysia",
    "Mumbai, Goa",
    "Paris, London",
    "Andaman & Nicobar Islands",
    "Dadra & Nagar Haveli and Daman & Diu",
    "Jammu & Kashmir, Ladakh",
    "Port Blair, Andaman and Nicobar Islands",
    "Switzerland (Lucerne, Interlaken, Zurich)",
    "(to be decided)",
  ])("One or two places stay as written: %s", (value) => {
    expect(shortDestination(value)).toEqual({ full: value, short: value });
  });

  test("Counts every place typed, but for a state that closes a list", () => {
    const cities = ["Kochi", "Dubai", "Baku", "Leh"];
    const states = ["Kerala", "Rajasthan"];
    const names = [...cities, ...states, "Goa", "Maldives", "Vietnam"];
    let seed = 20_261_223;
    const below = (limit: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((seed / 2_147_483_648) * limit);
    };
    const pick = (items: readonly string[]) => items[below(items.length)] ?? "";
    for (let round = 0; round < 5000; round += 1) {
      const typed = Array.from({ length: 1 + below(5) }, () => pick(names));
      const joins = typed.slice(1).map(() => pick([", ", " & ", " and "]));
      const text = typed.map((place, index) => `${place}${joins[index] ?? ""}`).join("");
      const closes =
        joins.at(-1) === ", " &&
        joins.slice(0, -1).some((join) => join !== ", ") &&
        states.includes(typed.at(-1) ?? "") &&
        !typed.slice(0, -1).some((place) => states.includes(place));
      const count = typed.length - (closes ? 2 : 1);
      const short = typed.length < 3 ? text : `${typed[0]} +${count}`;
      expect([text, shortDestination(text).short]).toEqual([text, short]);
    }
  });

  test("Keeps the whole value beside the short one", () => {
    expect(shortDestination("Hanoi  & Ha Long Bay, Vietnam").full).toBe(
      "Hanoi & Ha Long Bay, Vietnam"
    );
    expect(shortDestination("Goa,")).toEqual({ full: "Goa", short: "Goa" });
  });

  test("Is empty for an empty value", () => {
    for (const value of [undefined, null, "", " , "]) {
      expect(shortDestination(value)).toEqual({ full: "", short: "" });
    }
  });
});

describe("Short staff names", () => {
  test.each([
    ["Ananya Bhattacharjee", "Ananya B."],
    ["Venkatasubramanian Raghunathan Iyer", "Venkatasubramanian I."],
    ["  Ananya   Bhattacharjee ", "Ananya B."],
    ["Ananya", "Ananya"],
    ["Dr. Ananya Bhattacharjee", "Ananya B."],
    ["Dr. Rao", "Dr. Rao"],
    ["Rohan Mehta Jr.", "Rohan M."],
    ["Om Prakash", "Om P."],
    ["R. Venkatesan", "R. Venkatesan"],
    ["K.R. Narayanan", "K.R. Narayanan"],
    ["Ananya B", "Ananya B"],
    ["Ananya Bhattacharjee (Sales)", "Ananya B."],
    ["", ""],
  ])("%s", (name, short) => {
    expect(shortPersonName(name).short).toBe(short);
  });

  test("Keeps the whole name beside the short one", () => {
    expect(shortPersonName("Dr. Ananya  Bhattacharjee").full).toBe("Dr. Ananya Bhattacharjee");
    expect(shortPersonName(null)).toEqual({ full: "", short: "" });
  });
});

test.each([
  ["Ananya Bhattacharjee", "AB"],
  ["Dr. Ananya Bhattacharjee", "AB"],
  ["Ananya Bhattacharjee (Sales)", "AB"],
  ["Venkatasubramanian Raghunathan Iyer", "VI"],
  ["K.R. Nair", "KN"],
  ["Priya", "P"],
  ["Ananya (Sales)", "A"],
  ["Mr. Rao", "R"],
  ["आशा नायर", "आन"],
  ["", ""],
])("The initials of %s are %s", (name, initials) => {
  expect(personInitials(name)).toBe(initials);
});
