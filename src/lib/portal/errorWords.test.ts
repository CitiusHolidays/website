import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ConvexError } from "convex/values";
import { errorAsSent, errorWords } from "./errorWords";
import { mapMutationError } from "./runMutation";

const THROWN_CODE = /ConvexError\("([A-Z_]+)"\)/g;
const SENTENCE = /^[A-Z][a-z]+ .+\.$/;

describe("What a person reads about a failure", () => {
  test("is what the server or our own code wrote for them", () => {
    expect(errorWords(new ConvexError("Choose another date."))).toBe("Choose another date.");
    expect(errorWords(new ConvexError({ message: "“City” is now Goa.", now: {} }))).toBe(
      "“City” is now Goa."
    );
    expect(errorWords(new Error("bill.pdf exceeds the 15 MB limit."))).toBe(
      "bill.pdf exceeds the 15 MB limit."
    );
  });

  test("is a sentence, never the server's bare FORBIDDEN", () => {
    const words = "You do not have access to change this. Ask Operations or an Admin.";
    expect(errorWords(new ConvexError("FORBIDDEN"))).toBe(words);
    expect(mapMutationError(new Error("FORBIDDEN"), "Unable to save.")).toBe(words);
    expect(errorAsSent(new ConvexError("FORBIDDEN"))).toBe("FORBIDDEN");
  });

  test("is a sentence for every code that says more than that it did not work", () => {
    const codes = [
      "CORRUPT_OPERATIONAL_CONTROL",
      "OPERATIONAL_CHANGE_SET_UNDO_UNAVAILABLE",
      "OPERATIONAL_CONTROL_RELEASE_SETUP_REQUIRED",
      "OPERATIONAL_CONTROL_TEMPORARY_CHANGE_ACTIVE",
      "PRODUCTION_TEST_RUN_ALREADY_ACTIVE",
      "STALE_OPERATIONAL_CHANGE_SET",
    ];
    for (const code of codes) {
      expect(errorWords(new ConvexError(code))).toMatch(SENTENCE);
      expect(errorAsSent(new ConvexError(code))).toBe(code);
    }
  });

  test("is a sentence for every refusal of office check-in that staff can meet", () => {
    // Each of these is worded where it is met, or reaches nobody.
    const WORDED_ELSEWHERE = [
      "ALREADY_CLOCKED_OUT",
      "AWAY_REASON_NOT_NEEDED",
      "ENFORCEMENT_CONFIRMATION_REQUIRED",
      "GATEWAY_MISCONFIGURED",
      "NOT_CLOCKED_IN",
      "OFFICE_INACTIVE",
      "SESSION_CLOSED",
      "SESSION_LIMIT_REACHED",
    ];
    const folder = join(import.meta.dir, "../../../convex/crm");
    const sources = ["officeCheckInAccess.ts", "officeCheckInAdmin.ts", "officeCheckIns.ts"].map(
      (file) => readFileSync(join(folder, file), "utf8")
    );
    const thrown = [...sources.join("").matchAll(THROWN_CODE)].map(([, code]) => code);
    expect(thrown).toContain("NO_OFFICE_ASSIGNED");
    const silent = thrown.filter((code) => !errorWords(new ConvexError(code)));
    expect(silent.filter((code) => !WORDED_ELSEWHERE.includes(code))).toEqual([]);
  });

  test.each([
    ["a code without words of its own", new ConvexError("OPERATIONAL_CONTROL_COMMAND_CONFLICT")],
    ["a failed request", new TypeError("Failed to fetch")],
    ["a mistake in the code", new TypeError("Cannot read properties of undefined")],
    ["an answer that is not JSON", new SyntaxError("Unexpected token '<'")],
    ["a request that was stopped", new DOMException("The operation was aborted.", "AbortError")],
    [
      "an error the server did not word",
      new Error("[CONVEX M(crm/queries:update)] [Request ID: 4f] Server Error\n  Called by client"),
    ],
    ["nothing at all", undefined],
    ["an empty message", { message: " " }],
  ])("is never the text of %s", (_what, error) => {
    expect(errorWords(error)).toBeUndefined();
    expect(mapMutationError(error, "Unable to save.")).toBe("Unable to save.");
  });
});
