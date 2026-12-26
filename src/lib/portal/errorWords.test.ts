import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import { errorAsSent, errorWords } from "./errorWords";
import { mapMutationError } from "./runMutation";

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

  test.each([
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
