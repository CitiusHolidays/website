import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { fieldsNamedHere, problemAfterLeaving, problemWords } from "./problemWords";

const OTHER_WORDS = /series|batch/i;

test("Refusals about a travel series speak of groups here, and all others stay", () => {
  const ops = readFileSync("convex/crm/ops.ts", "utf8");
  const files = [ops, readFileSync("convex/crm/tripPassports.ts", "utf8")].join("");
  for (const said of [
    "Choose the travel series this external tour manager leads. This Job Card travels in series.",
    "This external tour manager is already linked to this Job Card and travel series. Update the existing assignment.",
    "Choose the travel batch this traveller is in.",
  ]) {
    // The server still says it this way, else the words here never come up.
    expect(files).toContain(said);
    const shown = problemWords(said);
    expect(shown).not.toMatch(OTHER_WORDS);
    expect(shown).not.toBe(said);
  }
  expect(problemWords("Add the hotel first.")).toBe("Add the hotel first.");
});

const sources = (folder: string, ending: string) =>
  readdirSync(folder)
    .filter((name) => name.endsWith(ending) && !name.includes("test"))
    .map((name) => readFileSync(`${folder}/${name}`, "utf8"))
    .join("");

test("A refusal calls a field what the form calls it", () => {
  expect(problemWords("“Food Preference” is now Jain. Someone else saved that.")).toBe(
    "“Food” is now Jain. Someone else saved that."
  );
  expect(problemWords("“Confirmed Pax” and “Notes” were changed.")).toBe(
    "“Number of people” and “Notes” were changed."
  );
  const server = sources("convex/crm", ".ts");
  const panels = sources("src/components/portal/operations/panels", ".tsx").toLowerCase();
  for (const [there, here] of fieldsNamedHere) {
    // Said by the server, and on a form here, else the pair is of no use.
    expect([there, server.includes(`"${there}"`)]).toEqual([there, true]);
    // One fact can stand in two fields: a name.
    const fields = panels.includes(`label="${here.toLowerCase()}"`) ? [here] : here.split(" and ");
    for (const field of fields.map((name) => name.toLowerCase())) {
      // "Note for Asha" has the name of its tour manager in it.
      const isThere = [`label="${field}"`, `label={\`${field} for $`].some((label) =>
        panels.includes(label)
      );
      expect([field, isThere]).toEqual([field, true]);
    }
  }
});

test("A refusal told after the panel is gone does not speak of what is still in it", () => {
  // As the server says it, to a page that reads the clash and to one that gets the error.
  const server = readFileSync("convex/crm/seenValues.ts", "utf8");
  const parts = [
    " while this form was open, so your change is not saved yet. What you typed is still here. Check it, then save again to keep it.",
    " while this form was open, so your change is not saved. What you typed is still here. Copy it, reload the page and enter it again.",
  ];
  for (const part of parts) {
    expect(server).toContain(part);
    expect(problemAfterLeaving(`Someone else saved that${part}`)).toBe(
      "Someone else saved that, so your change is not saved."
    );
  }
  expect(problemAfterLeaving("Add the hotel first.")).toBe("Add the hotel first.");
});
