import { describe, expect, test } from "bun:test";
import { PHONE_NUMBER_MESSAGE } from "./contact/phoneNumber";
import {
  formatConciergeResponseError,
  formatContactSubmissionError,
  formatJourneyPlannerResponseError,
  formatProfileUpdateError,
  readJsonError,
} from "./userFacingErrors";

describe("Stable user-facing error mapping", () => {
  test("Keeps approved validation and recovery guidance", () => {
    expect(
      formatContactSubmissionError({
        message: "Please provide a valid email address.",
        status: 400,
      })
    ).toBe("Please provide a valid email address.");
    expect(formatContactSubmissionError({ status: 429 })).toContain("wait a few minutes");
    expect(formatProfileUpdateError({ status: 401 })).toContain("Sign in again");
    expect(formatConciergeResponseError(413)).toContain("Shorten it");
    expect(formatJourneyPlannerResponseError(429)).toContain("try again shortly");
  });

  test("Keeps the profile phone validation message intact", () => {
    expect(formatProfileUpdateError({ message: PHONE_NUMBER_MESSAGE, status: 400 })).toBe(
      PHONE_NUMBER_MESSAGE
    );
  });

  test("Never exposes arbitrary server or exception messages", () => {
    const secret = "provider exploded with token secret-value";
    expect(formatContactSubmissionError({ message: secret, status: 503 })).not.toContain(secret);
    expect(formatProfileUpdateError({ message: secret, status: 500 })).not.toContain(secret);
    expect(formatConciergeResponseError(500)).not.toContain(secret);
    expect(formatJourneyPlannerResponseError(500)).not.toContain(secret);
  });

  test("Reads only a JSON error string and fails closed for malformed bodies", async () => {
    await expect(readJsonError(Response.json({ error: "Known error" }))).resolves.toBe(
      "Known error"
    );
    await expect(
      readJsonError(new Response("<html>gateway failure</html>", { status: 502 }))
    ).resolves.toBe("");
  });
});
