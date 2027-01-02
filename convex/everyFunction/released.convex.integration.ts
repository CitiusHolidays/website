import { writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ADDED_ARGUMENTS } from "../../src/lib/portal/addedArguments";
import { type BackendFunction, everyFunction } from "./everyFunction.fixture";
import released from "./releasedArguments.json";

/**
 * `releasedArguments.json` holds what every public function of the live release takes. To renew it once
 * the next release is live: in `addedArguments.ts` empty `ADDED_ARGUMENTS`, move what
 * `ADDED_SEEN` names to `sees` in the record, and then, on the code of that
 * release, run `ACCEPT_RELEASED_ARGUMENTS=<release> bun run test:convex convex/everyFunction/released`.
 */
const SWITCH = "ACCEPT_RELEASED_ARGUMENTS";
const release = process.env[SWITCH];

const namesOf = ({ args }: BackendFunction) =>
  args.type === "object" ? Object.keys(args.value).sort() : [];

test("what a function takes since the live release is left out for a server of that release", async () => {
  const writes = (await everyFunction()).filter(
    ({ isPublic, kind }) => isPublic && kind !== "query"
  );
  if (release) {
    const takes = Object.fromEntries(writes.map((each) => [each.id, namesOf(each).join(" ")]));
    writeFileSync(
      new URL("./releasedArguments.json", import.meta.url),
      `${JSON.stringify({ release, sees: released.sees, takes }, null, 2)}\n`
    );
    return;
  }
  const known = new Map(Object.entries(released.takes));
  const added = writes.flatMap((each): [string, string[]][] => {
    const takes = known.get(each.id);
    const before = new Set(takes?.split(" "));
    const names = takes === undefined ? [] : namesOf(each).filter((name) => !before.has(name));
    return names.length > 0 ? [[each.id, names]] : [];
  });
  expect(Object.fromEntries(added)).toEqual(Object.fromEntries(ADDED_ARGUMENTS));
  // The other way round: a page of the live release goes on saving on this server.
  const refused = writes.flatMap((each) => {
    const before = new Set(known.get(each.id)?.split(" "));
    const now = new Set(namesOf(each));
    const gone = [...before].filter((name) => name && !now.has(name));
    const needed =
      known.has(each.id) && each.args.type === "object"
        ? Object.entries(each.args.value).flatMap(([name, { optional }]) =>
            optional || before.has(name) ? [] : [name]
          )
        : [];
    return [...gone, ...needed].map((name) => `${each.id} ${name}`);
  });
  expect(refused).toEqual([]);
});
