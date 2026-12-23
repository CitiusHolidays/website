import { describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { travellerGuardianDetails } from "./travellerList/travellerGuardianDetails";

const plain = (markup) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const text = (row) =>
  plain(
    renderToStaticMarkup(
      <div>{travellerGuardianDetails({ fullName: "Synthetic", id: "t1", ...row })}</div>
    )
  );
const consent = {
  note: "",
  receivedAt: Date.parse("2026-11-07T12:00:00Z"),
  recordedByName: "Synthetic Ops Lead",
};

describe("Traveller guardian cell", () => {
  test("Minor is a fact, in grey; a consent still owed stays amber", () => {
    const badges = new JSDOM(
      renderToStaticMarkup(
        <div>{travellerGuardianDetails({ fullName: "Synthetic", id: "t1", isMinor: true })}</div>
      )
    ).window.document;
    const classOf = (label) =>
      [...badges.querySelectorAll("span")].find((badge) => badge.textContent === label).className;
    expect(classOf("Minor")).toContain("text-brand-muted");
    expect(classOf("Consent pending")).not.toContain("text-brand-muted");
  });

  test("Names both guardians on a minor, or says none is linked", () => {
    expect(
      text({
        guardians: [
          { fullName: "Meera Iyer", id: "g1" },
          { fullName: "Ravi Iyer", id: "g2" },
        ],
        isMinor: true,
      })
    ).toBe("Minor Guardians: Meera Iyer, Ravi Iyer Consent pending");
    expect(text({ guardians: [{ fullName: "Meera Iyer", id: "g1" }], isMinor: true })).toBe(
      "Minor Guardian: Meera Iyer Consent pending"
    );
    expect(text({ guardians: [], isMinor: true })).toBe("Minor No guardian linked Consent pending");
  });

  test("Shows sheet guardians that did not match next to the linked one", () => {
    expect(
      text({
        guardianSheetReferences: ["Anil Rao"],
        guardians: [{ fullName: "Meera Iyer", id: "g1" }],
        isMinor: true,
      })
    ).toBe("Minor Guardian: Meera Iyer Sheet guardian not matched: Anil Rao Consent pending");
    expect(text({ guardianSheetReferences: ["Anil Rao", "Asha Rao"], isMinor: null })).toBe(
      "Age not recorded · sheet guardians: Anil Rao, Asha Rao"
    );
  });

  test("Lists the minors a guardian covers and stays quiet otherwise", () => {
    expect(
      text({
        guardianOf: [
          { fullName: "Kavya Iyer", id: "m1" },
          { fullName: "Rohan Iyer", id: "m2" },
        ],
        isMinor: false,
      })
    ).toBe("Guardian of Kavya Iyer, Rohan Iyer");
    expect(text({ isMinor: false })).toBe("Adult");
    expect(text({ isMinor: null })).toBe("");
  });

  test("Shows parental consent as received or pending on minors only", () => {
    expect(text({ guardians: [], isMinor: true, parentalConsent: consent })).toBe(
      "Minor No guardian linked Consent received"
    );
    expect(text({ isMinor: true, parentalConsent: null })).toContain("Consent pending");
    expect(text({ isMinor: false, parentalConsent: null })).toBe("Adult");
    expect(text({ isMinor: null, parentalConsent: null })).toBe("");
    expect(
      text({ guardianOf: [{ fullName: "Kavya Iyer", id: "m1" }], isMinor: false })
    ).not.toContain("Consent");
  });
});
