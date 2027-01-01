import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasOwnKey } from "../../src/lib/runtimeValues";

/**
 * Which spec presses each button that saves with one press, by its whole name. A trailing * stands for
 * the code or the person that follows. A name that is missing here fails the sweep.
 */
const SAVED_BY = {
  "A room of their own": "journeys/writes.spec.ts",
  "All applied for": "journeys/writes.spec.ts",
  Approve: "journeys/writes.spec.ts",
  "Approve (Head) for *": "journeys/writes.spec.ts",
  "Approve APR-*": "journeys/writes.spec.ts",
  "Clear all": "journeys/notices.spec.ts",
  "Clock in": "journeys/newScreens.spec.ts",
  "Convert to Query": "journeys/writes.spec.ts",
  "Dismiss lead": "journeys/writes.spec.ts",
  "Enable E2E *": "journeys/writes.spec.ts",
  "Finance approve": "journeys/writes.spec.ts",
  "Give *": "journeys/writes.spec.ts",
  "Mark as checked": "journeys/adminOnly.spec.ts",
  "Move to In Operations": "journeys/writes.spec.ts",
  "Not travelling": "journeys/writes.spec.ts",
  "Put them together": "journeys/writes.spec.ts",
  "Resend verification": "journeys/adminOnly.spec.ts",
  "Save draft": "post-tour-report.spec.ts",
  "Save profile": "journeys/writes.spec.ts",
  "Save the note": "journeys/broughtBack.spec.ts",
  "Save the note for *": "journeys/writes.spec.ts",
  "Send again: *": "journeys/adminOnly.spec.ts",
  "Send password reset": "journeys/writes.spec.ts",
  "Send to Sales for *": "workflow/role-semantics.spec.ts",
  "Send verification": "journeys/adminOnly.spec.ts",
  "Start pilot": "journeys/writes.spec.ts",
  "Submit for approval": "finance-expense.spec.ts",
  "Submit report": "post-tour-report.spec.ts",
  "Take out *": "journeys/writes.spec.ts",
} satisfies Record<string, string>;

/**
 * "Save" stands on many forms and says nothing about which one is meant. So each is named with the
 * panel it is in, and its spec presses it with `saveThing`, which looks at that panel.
 */
const SAVED_IN = {
  group: "journeys/writes.spec.ts",
  hotel: "journeys/writes.spec.ts",
  person: "journeys/writes.spec.ts",
} satisfies Record<string, string>;

/** The panel an address opens in Operations or beside a list, by its kind. Else the page. */
export function placeOf(address: string) {
  const { pathname, searchParams } = new URL(address);
  return searchParams.get("thing")?.split(".")[0] || searchParams.get("open") || pathname;
}

const codeOf = (spec: string) => readFileSync(join(process.cwd(), "e2e/specs", spec), "utf8");

/** The style sheet can write a first letter large, so its size says nothing here. */
const plain = (text: string) => text.toLowerCase();

/** Whether a name of SAVED_BY is this button's whole name. */
export function isNamed(known: string, name: string) {
  return known.endsWith("*")
    ? plain(name).startsWith(plain(known.slice(0, -1))) && name.length >= known.length
    : plain(name) === plain(known);
}

const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

/** Whether a spec holds the name as a string of its code. In a comment it presses nothing. */
export function isInCode(source: string, known: string) {
  const code = withoutComments(source);
  const start = known.endsWith("*") ? `"${known.slice(0, -1)}` : `"${known}"`;
  return plain(code).includes(plain(start));
}

/** Whether SAVED_BY names a spec for this button, and that spec's code names the button. */
export function isPressedElsewhere(name: string, place: string) {
  if (plain(name) === "save") {
    return (
      hasOwnKey(SAVED_IN, place) &&
      withoutComments(codeOf(SAVED_IN[place])).includes(`saveThing(page, "${place}")`)
    );
  }
  return Object.entries(SAVED_BY).some(
    ([known, spec]) => isNamed(known, name) && isInCode(codeOf(spec), known)
  );
}
