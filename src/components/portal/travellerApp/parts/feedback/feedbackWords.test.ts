import { expect, test } from "bun:test";
import {
  answersLine,
  dayReached,
  indianDay,
  isOpen,
  notesLine,
  type Opening,
  openingLine,
  phoneCaption,
  reopenLabel,
} from "./feedbackWords";

const OPEN: Opening = {
  closedAt: null,
  inApp: true,
  opensOn: "2027-01-18",
  severalGroups: false,
  today: "2027-01-18",
};
const BEFORE = { ...OPEN, today: "2027-01-17" };
const CLOSED_AT = Date.parse("2027-01-20T06:00:00Z");

test("The last day begins at midnight in India, wherever the reader is", () => {
  expect(indianDay(Date.parse("2027-01-17T18:29:59Z"))).toBe("2027-01-17");
  expect(indianDay(Date.parse("2027-01-17T18:30:00Z"))).toBe("2027-01-18");
  expect([dayReached(OPEN), dayReached(BEFORE)]).toEqual([true, false]);
});

const NOBODY = "Nobody can send feedback: travellers do not see this trip in the app yet.";
const KEPT = { ...BEFORE, closedAt: Date.parse("2027-01-10T06:00:00Z") };
const CLOSED = { ...OPEN, closedAt: CLOSED_AT };
const GROUPS = { severalGroups: true };

test.each<[string, Opening, string, boolean]>([
  [
    "not open yet",
    BEFORE,
    "Closed. It opens automatically on 18/01/2027, the last day of the trip.",
    false,
  ],
  [
    "not open yet, several groups",
    { ...BEFORE, ...GROUPS },
    "Closed. It opens automatically from 18/01/2027, each group on its own last day.",
    false,
  ],
  ["open", OPEN, "Open to travellers from 18/01/2027. Close it when you have what you need.", true],
  [
    "open, several groups",
    { ...OPEN, ...GROUPS },
    "Open to travellers from 18/01/2027, each group on its own last day. Close it when you have what you need.",
    true,
  ],
  ["not in the app, before the day", { ...BEFORE, inApp: false }, NOBODY, false],
  ["not in the app, on the day", { ...OPEN, inApp: false }, NOBODY, false],
  [
    "closed after it opened",
    CLOSED,
    "Closed on 20/01/2027. Travellers cannot send feedback or add photos.",
    false,
  ],
  [
    "kept closed",
    KEPT,
    "Closed on 10/01/2027. It will not open automatically on 18/01/2027, the last day of the trip.",
    false,
  ],
  [
    "kept closed, several groups",
    { ...KEPT, ...GROUPS },
    "Closed on 10/01/2027. It will not open automatically from 18/01/2027, each group on its own last day.",
    false,
  ],
  [
    "without dates",
    { ...OPEN, opensOn: null },
    "Closed. It opens automatically on the last day of the trip. This trip has no dates yet.",
    false,
  ],
  [
    "a day that could not be read",
    { ...OPEN, opensOn: undefined },
    "Closed. It opens automatically on the last day of the trip.",
    false,
  ],
])("%s", (_name, opening, line, open) => {
  expect(openingLine(opening)).toBe(line);
  expect(isOpen(opening)).toBe(open);
});

test("Midnight in India turns it from closed to open", () => {
  const at = (iso: string) => openingLine({ ...OPEN, today: indianDay(Date.parse(iso)) });
  expect(at("2027-01-17T18:29:59Z")).toStartWith("Closed. It opens automatically on 18/01/2027");
  expect(at("2027-01-17T18:30:00Z")).toStartWith("Open to travellers from 18/01/2027");
});

test("Taking a closing back promises only what happens", () => {
  expect(reopenLabel(KEPT)).toBe("Let it open on 18/01/2027");
  expect(reopenLabel({ ...KEPT, ...GROUPS })).toBe("Let it open from 18/01/2027");
  expect(reopenLabel(CLOSED)).toBe("Open it again");
  expect(reopenLabel({ ...CLOSED, inApp: false })).toBe("Let it open");
  expect(reopenLabel({ ...KEPT, opensOn: null })).toBe("Let it open");
});

test("The phone's caption says the same as the part", () => {
  expect(phoneCaption(OPEN)).toBeUndefined();
  expect(phoneCaption({ ...OPEN, ...GROUPS })).toBe(
    "Each group gets this form on its own last day."
  );
  expect(phoneCaption(BEFORE)).toBe("Travellers get the form here on 18/01/2027.");
  expect(phoneCaption({ ...BEFORE, ...GROUPS })).toBe(
    "Travellers get the form here from 18/01/2027."
  );
  expect([CLOSED, KEPT].map(phoneCaption)).toEqual(
    Array.from({ length: 2 }, () => "Closed: travellers have no form here.")
  );
  expect(phoneCaption({ ...OPEN, inApp: false })).toContain("until they see this trip");
});

test("Answers are plain counts, and a count that stopped says so", () => {
  expect(answersLine({ app: 0, links: 0, more: false })).toBe("No answers yet");
  expect(answersLine({ app: 1, links: 0, more: false })).toBe("1 answer: 1 from the app");
  expect(answersLine({ app: 63, links: 4, more: false })).toBe(
    "67 answers: 63 from the app, 4 from feedback links"
  );
  expect(answersLine({ app: 490, links: 10, more: true })).toBe(
    "More than 500 answers. The newest: 490 from the app, 10 from feedback links"
  );
  expect(notesLine({ count: 0, more: false })).toBe("None");
  expect(notesLine({ count: 1, more: false })).toBe("1 note");
  expect(notesLine({ count: 100, more: true })).toBe("More than 100 notes");
});
