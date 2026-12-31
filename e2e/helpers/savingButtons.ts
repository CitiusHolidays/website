import { readFileSync } from "node:fs";
import { join } from "node:path";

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
  Save: "journeys/writes.spec.ts",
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

/** The style sheet can write a first letter large, so its size says nothing here. */
const plain = (text: string) => text.toLowerCase();

/** Whether a name of SAVED_BY is this button's whole name. */
export function isNamed(known: string, name: string) {
  return known.endsWith("*")
    ? plain(name).startsWith(plain(known.slice(0, -1))) && name.length >= known.length
    : plain(name) === plain(known);
}

/** Whether a spec holds the name as a string of its code. In a comment it presses nothing. */
export function isInCode(source: string, known: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  const start = known.endsWith("*") ? `"${known.slice(0, -1)}` : `"${known}"`;
  return plain(code).includes(plain(start));
}

/** Whether SAVED_BY names a spec for this button, and that spec's code names the button. */
export function isPressedElsewhere(name: string) {
  return Object.entries(SAVED_BY).some(
    ([known, spec]) =>
      isNamed(known, name) &&
      isInCode(readFileSync(join(process.cwd(), "e2e/specs", spec), "utf8"), known)
  );
}
