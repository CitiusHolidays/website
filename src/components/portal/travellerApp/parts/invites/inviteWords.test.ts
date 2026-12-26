import { expect, test } from "bun:test";
import { renderTripInviteEmail } from "@convex/lib/tripInviteEmail";
import { inviteLetter } from "./inviteWords";

const WHITESPACE = /\s+/g;
const oneLine = (text: string) => text.replace(WHITESPACE, " ");

test.each([
  ["with a destination and dates", "Srinagar", "2026-12-09", "2026-12-12"],
  ["before the trip has either", "", "", ""],
])("the phone shows the email's own words %s", async (_name, destination, start, end) => {
  const sent = await renderTripInviteEmail(
    {
      destination,
      endDate: end,
      expiresAt: Date.parse("2027-01-22T06:00:00Z"),
      firstName: "Asha",
      startDate: start,
    },
    "https://citius.test"
  );
  const letter = inviteLetter({ destination, end, start }, "Asha Rao", "2026-12-23");
  expect(letter.subject).toBe(sent.subject);
  const text = oneLine(sent.text);
  for (const words of [letter.greeting, letter.body, letter.closing]) {
    expect(text).toContain(words);
  }
  for (const { label, value } of letter.details) {
    expect(text).toContain(`${label} ${value}`);
  }
  expect(oneLine(sent.html)).toContain(letter.button);
});
