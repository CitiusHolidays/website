import { describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { renderTripInviteEmail, withInviteToken } from "./tripInviteEmail";

const TOKEN = "T".repeat(43);
const WHITESPACE = /\s+/g;
const content = {
  destination: "Srinagar",
  endDate: "2026-12-12",
  expiresAt: Date.parse("2026-12-31T06:00:00Z"),
  firstName: "Asha",
  startDate: "2026-12-09",
};

const words = (text: string) => text.replace(WHITESPACE, " ");

describe("trip invite email", () => {
  test("names the trip and its dates, and has one button with the traveller's link", async () => {
    const frozen = await renderTripInviteEmail(content, "https://citius.test");
    const sent = withInviteToken(frozen, TOKEN);
    expect(sent.subject).toBe("Your Srinagar trip is in the app");
    const text = words(sent.text);
    expect(text).toContain("Hi Asha,");
    expect(text).toContain("Trip Srinagar");
    expect(text).toContain("Travel dates 9 Dec 2026 – 12 Dec 2026");
    expect(text).toContain("only for you and works once, until 31 Dec 2026");
    expect(text).toContain(`https://citius.test/app/invite#token=${TOKEN}`);
    const dom = new JSDOM(sent.html);
    const links = [...dom.window.document.querySelectorAll("a")];
    dom.window.close();
    // The button, and the same address again as the plain link every Citius email carries.
    expect(links.map((link) => link.textContent?.trim())).toEqual([
      "Open your trip",
      "use the direct link",
    ]);
    expect(new Set(links.map((link) => link.href))).toEqual(
      new Set([`https://citius.test/app/invite#token=${TOKEN}`])
    );
  });

  test("keeps the link's secret out of the message until it is sent", async () => {
    const frozen = await renderTripInviteEmail(content, "https://citius.test");
    expect(`${frozen.html}${frozen.text}${frozen.subject}`).not.toContain(TOKEN);
  });

  test("still reads well when the trip has no destination or dates yet", async () => {
    const message = await renderTripInviteEmail(
      { ...content, destination: "", endDate: "", startDate: "" },
      "https://citius.test"
    );
    expect(message.subject).toBe("Your trip with Citius Holidays is in the app");
    expect(words(message.text)).not.toContain("Travel dates");
  });
});
