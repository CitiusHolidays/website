import { describe, expect, test } from "bun:test";
import {
  type Agreement,
  agreementFacts,
  helpText,
  readYes,
  standingText,
} from "./phoneMessagesModel";

const NOW = Date.parse("2026-12-31T10:00:00Z");
const YES = { day: "2026-12-31", how: "phone_call", time: "9:05", who: "traveller" };
const AGREED: Agreement = {
  canRecord: true,
  channel: "whatsapp",
  given: { at: NOW, place: "staff_phone_call", recordedByName: "Asha" },
  isMinor: false,
  phone: "+919999900001",
  phoneEnding: "0001",
  problem: null,
  state: "agreed",
};

describe("a yes that staff record", () => {
  test("is kept to the minute in India", () => {
    expect(readYes(YES, NOW)).toEqual({
      agreedAt: Date.parse("2026-12-31T03:35:00Z"),
      how: "phone_call",
    });
  });

  test("names every missing part, and refuses a time that is still to come", () => {
    const problems = (change: Partial<typeof YES>) => {
      const read = readYes({ ...YES, ...change }, NOW);
      return "fieldErrors" in read ? Object.keys(read.fieldErrors).sort() : [];
    };
    expect(problems({ how: "", who: "" })).toEqual(["how", "who"]);
    expect(problems({ day: "" })).toEqual(["day"]);
    for (const time of ["", "25:00", "9", "15:31"]) {
      expect(problems({ time })).toEqual(["time"]);
    }
  });
});

describe("what staff read", () => {
  test("the facts of a yes, or one line about why there is none", () => {
    expect(agreementFacts(AGREED).map(({ value }) => value)).toEqual([
      "WhatsApp, on the number ending 0001",
      "31/12/2026, 15:30 IST",
      "Phone call",
      "Asha",
    ]);
    expect(standingText(AGREED)).toBe("");
    const none: Agreement = { ...AGREED, given: null, state: "none" };
    expect(agreementFacts(none)).toEqual([]);
    expect(standingText(none)).toContain("invites go by email");
    expect(standingText({ ...none, state: "stopped" })).toContain("asked for no more messages");
    expect(standingText({ ...none, isMinor: true })).toContain("minor");
    const noNumber = { given: null, phoneEnding: "", state: "none" } as const;
    expect(standingText({ ...AGREED, ...noNumber, channel: null, problem: "no_number" })).toContain(
      "cell number"
    );
  });

  test("the question to ask names the channel, and withdrawing says whom it covers", () => {
    expect(helpText({ ...AGREED, channel: "rcs", state: "none" })).toContain("RCS");
    expect(helpText(AGREED)).toContain("everyone who uses this number");
    expect(helpText({ ...AGREED, canRecord: false })).toBeUndefined();
  });
});
