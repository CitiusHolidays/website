import type { Company } from "@convex/everyFunction/company.fixture";
import { hasOwnKey, isRuntimeString } from "@convex/lib/runtimeValues";
import schema from "@convex/schema";
import { fromAny } from "@total-typescript/shoehorn";
import type { Value } from "convex/values";

interface Field {
  isOptional: "optional" | "required";
  kind: string;
  members?: readonly Field[];
  value?: Value;
}

/** What staff do not type, or what decides how far a record is and not what it says. */
const NOT_TYPED =
  /(?:By|Id|Key|Code|Reference|Source|Text|Status|Stage|State|Consent|Permission|Hash|Digest|status|currency|cancellation)$|^(?:import|cancel|commercialProjection|marketing|sourceS)/;
const MONEY = /(?:Amount|Cost|Fare|Price|Rate)$|^fare$/;
const DAY = /Date$/;
const CAPITAL = /(?=[A-Z])/;

/** The same number for the same name, wherever the field is put. */
export const numberOf = (name: string, below: number) =>
  [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 1_000_003, 7) % below;

const OWN = "Own";

/** A value of its own for each field, so that a page that shows the wrong one shows another word. */
function ownValue(name: string, { kind, members = [] }: Field, whose: string): Value | undefined {
  const seed = whose === OWN ? name : `${whose} ${name}`;
  if (kind === "string" && DAY.test(name)) {
    return `2027-08-${String(numberOf(seed, 28) + 1).padStart(2, "0")}`;
  }
  if (kind === "string") {
    return `${whose} ${name.split(CAPITAL).join(" ").toLowerCase()}`;
  }
  if (kind === "float64" && MONEY.test(name)) {
    return 1000 + numberOf(seed, 900);
  }
  const word = kind === "union" ? members.at(-1) : undefined;
  return word?.kind === "literal" && isRuntimeString(word.value) ? word.value : undefined;
}

/**
 * Fills every field that these records leave open, as a record that staff have worked on is. With
 * `whose`, the words of one person differ from those of the next.
 */
export async function fillOpenFields({ t }: Company, ids: readonly string[], whose = OWN) {
  await t.run(async ({ db }) => {
    for (const table of Object.keys(schema.tables)) {
      if (!hasOwnKey(schema.tables, table)) {
        continue;
      }
      const { fields } = fromAny<{ fields: Record<string, Field> }, unknown>(
        schema.tables[table].validator
      );
      const fill = async (id: NonNullable<ReturnType<typeof db.normalizeId<typeof table>>>) => {
        const row = fromAny<Record<string, Value>, unknown>(await db.get(table, id));
        const open = Object.entries(fields ?? {}).flatMap(([name, field]) => {
          const isOpen =
            row[name] === undefined ||
            row[name] === "" ||
            (row[name] === 0 && field.isOptional === "optional");
          const value = isOpen && !NOT_TYPED.test(name) ? ownValue(name, field, whose) : undefined;
          return value === undefined ? [] : [[name, value] as const];
        });
        // SAFETY: each value is made from the field's own validator.
        await db.patch(table, id, fromAny<never, unknown>(Object.fromEntries(open)));
      };
      // biome-ignore lint/performance/noAwaitInLoops: one table after another
      await Promise.all(ids.flatMap((each) => db.normalizeId(table, each) ?? []).map(fill));
    }
  });
}
