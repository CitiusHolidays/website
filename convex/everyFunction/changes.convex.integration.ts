import { expect, test } from "vitest";
import { ALL_ROLES, getRolePermissions } from "../crm/lib/rolePolicy";
import { freshInputs, type Inputs, moreCalls, NOT_REACHED } from "./calls.fixture";
import { CUSTOMER, ORGANIZER, STRANGER } from "./company.fixture";
import { everyFunction, takesInputs } from "./everyFunction.fixture";
import { changesOf, readEverything } from "./ledger.fixture";
import { openCompanyAtWork } from "./operations.fixture";
import { compareWithRecord } from "./record.fixture";

/** Whoever may do the least comes first, so a call is made by the person whose job it is. */
const CALLERS = [
  ...[...ALL_ROLES].sort(
    (left, right) => getRolePermissions([left]).length - getRolePermissions([right]).length
  ),
  CUSTOMER,
  ORGANIZER,
  STRANGER,
  null,
];

test("every change writes, deletes, schedules and tells the same people as before", async () => {
  const company = await openCompanyAtWork();
  const everything = await readEverything(company);
  const modules = new Map<string, string>();
  const functions = (await everyFunction()).filter(
    (called) =>
      called.kind === "mutation" &&
      !(NOT_REACHED.has(called.id) || called.id.startsWith("crm/e2e")) &&
      // The jobs that run by the clock take no inputs.
      (called.isPublic || !takesInputs(called))
  );
  const known = new Map(functions.map((called) => [called.id, called]));
  const second = moreCalls(company).map(({ id, inputs, when }) => ({
    called: known.get(id),
    inputs: inputs satisfies Inputs,
    when: ` when ${when}`,
  }));
  const first = functions.map((called) => ({ called, inputs: {}, when: "" }));
  const unreached: string[] = [];
  for (const { called, inputs, when } of [...first, ...second]) {
    if (!called) {
      unreached.push(`a second call${when}, of a function that is gone`);
      continue;
    }
    const title = `${called.id}${when}`;
    let words = "";
    for (const who of called.isPublic ? CALLERS : [null]) {
      try {
        const args = { ...(await freshInputs(company, called)), ...inputs };
        const lines = await changesOf(company, who, { args, called }, everything);
        words = [
          `${title} by ${who ?? (called.isPublic ? "nobody signed in" : "the clock")}`,
          ...lines,
        ].join("\n");
        break;
      } catch {
        // Not for this person: the access record says so.
      }
    }
    if (words) {
      const [area] = called.id.split(":");
      modules.set(area, `${modules.get(area) ?? ""}${words}\n`);
    } else {
      unreached.push(title);
    }
  }
  expect.soft(unreached, "Nobody could make these changes").toEqual([]);
  expect(compareWithRecord("changes", modules)).toBe("");
}, 120_000);
