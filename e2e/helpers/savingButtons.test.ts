import { describe, expect, test } from "bun:test";
import { isInCode, isNamed, isPressedElsewhere, placeOf } from "./savingButtons";

describe("Buttons that save", () => {
  test("Match a whole name, and a code only where a * stands for it", () => {
    expect(isNamed("Finance approve", "Finance Approve")).toBe(true);
    expect(isNamed("Done", "Done and close")).toBe(false);
    expect(isNamed("Approve", "Approve all requests")).toBe(false);
    expect(isNamed("Approve APR-*", "Approve APR-0003")).toBe(true);
    expect(isNamed("Approve APR-*", "Approve APR-")).toBe(false);
    expect(isNamed("Take out *", "Take out")).toBe(false);
  });

  test("Do not take a comment for a press", () => {
    expect(isInCode('row.getByRole("button", { name: "Save draft" })', "Save draft")).toBe(true);
    expect(isInCode('// presses "Save draft" later', "Save draft")).toBe(false);
    expect(isInCode('/** "Save draft" */\nconst a = 1;', "Save draft")).toBe(false);
    expect(isInCode('name: "Save draft and send"', "Save draft")).toBe(false);
    expect(isInCode('open("https://x.test"); press("Approve APR-0001")', "Approve APR-*")).toBe(
      true
    );
  });

  test("Take a plain Save for pressed only in the panel whose spec presses it", () => {
    const at = (thing: string) => placeOf(`https://x.test/portal/operations/people?thing=${thing}`);
    expect(at("person.jobCards_1.travellers_1")).toBe("person");
    expect(isPressedElsewhere("Save", at("person.jobCards_1.travellers_1"))).toBe(true);
    expect(isPressedElsewhere("Save", at("children.jobCards_1"))).toBe(false);
    expect(isPressedElsewhere("Save", "/portal/settings")).toBe(false);
  });

  test("Know the made-up company's own, and nothing new", () => {
    expect(isPressedElsewhere("Approve APR-0004", "/portal")).toBe(true);
    expect(isPressedElsewhere("Send to Sales for Q-0002", "/portal")).toBe(true);
    expect(isPressedElsewhere("Send to Sales", "/portal")).toBe(false);
    expect(isPressedElsewhere("Approve all requests", "/portal")).toBe(false);
    expect(isPressedElsewhere("Submit to the client", "/portal")).toBe(false);
  });
});
