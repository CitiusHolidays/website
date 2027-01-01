import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { KNOWN_GAPS } from "./knownGaps";
import { noticeProblems } from "./noticeReaders";
import { offeredActions } from "./offeredActions";
import { ACTIONS_WITHOUT_A_SAVE, RECORD_ACTIONS, type RecordActionCheck } from "./recordActions";
import {
  type Colleagues,
  ISSUER,
  insertColleagues,
  insertPerson,
  insertRecords,
  NOW,
  PEOPLE,
  RECORD_KINDS,
  type RecordKind,
} from "./world.fixture";

/**
 * Every action the screens offer, for every role and every state of a record, against the server's
 * own answer. The save runs for real and is taken back, so a rule is tried, never read.
 */
type Test = ReturnType<typeof convexTest>;
type Problem =
  | "allowed, but hidden"
  | "flag is wrong"
  | "offered, but refused"
  | "open to who cannot see it";

class TakeBack extends Error {}

/** The words of a refusal, or null when the save went through. The save itself is always undone. */
async function refusalOf(save: (undo: () => never) => Promise<void>) {
  try {
    await save(() => {
      throw new TakeBack("undone");
    });
  } catch (error) {
    if (error instanceof ConvexError) {
      return String(error.data);
    }
    if (error instanceof Error && error.message === "undone") {
      return null;
    }
    throw error;
  }
  throw new Error("A tried save was not undone");
}

/** The row and its actions, or null for a person the server does not give the row to. */
async function readOffer(actor: ReturnType<Test["withIdentity"]>, kind: RecordKind, id: string) {
  const offers: Awaited<ReturnType<typeof offeredActions>>[] = [];
  try {
    await actor.mutation(async (ctx) => {
      offers.push(await offeredActions(ctx, kind, id));
    });
  } catch (error) {
    if (!(error instanceof ConvexError)) {
      throw error;
    }
  }
  return offers[0] ?? null;
}

function problemOf(
  accepted: boolean,
  offer: Awaited<ReturnType<typeof readOffer>>,
  action: string,
  flags: readonly string[] | undefined
): Problem | null {
  if (!offer) {
    return accepted ? "open to who cannot see it" : null;
  }
  if (flags && flags.some((flag) => offer.allowed.has(flag)) !== accepted) {
    return "flag is wrong";
  }
  if (offer.ids.includes(action) === accepted) {
    return null;
  }
  return accepted ? "allowed, but hidden" : "offered, but refused";
}

const HELP = {
  "allowed, but hidden":
    "The server takes it from this person, and the screen does not show it. A new action: show it. An old one: what a role is shown is the owner's to decide, so write down in knownGaps.ts why it stays hidden.",
  "flag is wrong":
    "The flag on the row and the save disagree. Let both ask the same gate, as in convex/crm/jobCardActions.ts, never a copy of its conditions.",
  "offered, but refused":
    "A new action: offer it by a flag on the row that asks the same gate as the save. An old one: what a role is shown is the owner's to decide, so write it down in knownGaps.ts with what the refusal tells them.",
  "open to who cannot see it":
    "The save went through for a person who cannot read the record. Check in its gate that they see it.",
} satisfies Record<Problem, string>;

/** Who the server let through, for every action in every state. States with the same answer share a line. */
class Answers {
  readonly #accepted = new Map<string, Map<string, string[]>>();

  add(action: string, state: string, person: string, accepted: boolean) {
    const states = this.#accepted.get(action) ?? new Map<string, string[]>();
    states.set(state, [...(states.get(state) ?? []), ...(accepted ? [person] : [])]);
    this.#accepted.set(action, states);
  }

  text() {
    return [...this.#accepted]
      .map(([action, states]) => {
        const alike = new Map<string, string[]>();
        for (const [state, people] of states) {
          const who = people.join(", ") || "nobody";
          alike.set(who, [...(alike.get(who) ?? []), state]);
        }
        const lines = [...alike].map(
          ([who, same]) => `  ${who}\n${same.map((state) => `    ${state}`).join("\n")}`
        );
        return `${action}\n${lines.join("\n")}\n`;
      })
      .join("\n");
  }
}

async function findProblems(kind: RecordKind) {
  const t = convexTest(schema, modules);
  const colleagues: Colleagues = await t.run((ctx) => insertColleagues(ctx));
  const found = new Map<string, { cases: string[]; problem: Problem }>();
  const offeredIds = new Set<string>();
  const lostNotices = new Set<string>();
  const answers = new Answers();
  const actions = Object.entries<RecordActionCheck>(RECORD_ACTIONS[kind]);
  // One person after the other: they share the database, and a try holds it until it is undone.
  for (const label of PEOPLE) {
    // biome-ignore lint/performance/noAwaitInLoops: see above.
    const { made, person } = await t.run(async (ctx) => {
      const added = await insertPerson(ctx, label);
      return {
        made: await insertRecords(kind, { colleagues, ctx, person: added }),
        person: added,
      };
    });
    const actor = t.withIdentity({
      issuer: ISSUER,
      subject: person.subject,
      tokenIdentifier: person.authUserId,
    });
    for (const { id, state } of made) {
      // biome-ignore lint/performance/noAwaitInLoops: one after the other, as above.
      const offer = await readOffer(actor, kind, id);
      for (const offered of offer?.ids ?? []) {
        offeredIds.add(offered);
      }
      for (const [action, { flags, save }] of actions) {
        // biome-ignore lint/performance/noAwaitInLoops: one after the other, as above.
        const refusal = await refusalOf(async (undo) => {
          await actor.mutation(async (ctx) => {
            await save(ctx, id, colleagues);
            for (const lost of await noticeProblems(ctx)) {
              lostNotices.add(lost);
            }
            undo();
          });
        });
        answers.add(action, state, label, refusal === null);
        const problem = problemOf(refusal === null, offer, action, flags);
        if (problem) {
          const key = `${kind}.${action}: ${problem}`;
          const entry = found.get(key) ?? { cases: [], problem };
          entry.cases.push(`${label}, ${state}${refusal ? `. The server: ${refusal}` : ""}`);
          found.set(key, entry);
        }
      }
    }
  }
  return { answers: answers.text(), found, lostNotices, offeredIds };
}

function report(found: Awaited<ReturnType<typeof findProblems>>["found"]) {
  const known = new Map(KNOWN_GAPS.map(({ count, gap }) => [gap, count]));
  return [...found].flatMap(([key, { cases, problem }]) => {
    const allowed = known.get(key) ?? 0;
    return cases.length > allowed
      ? [
          `${key} in ${cases.length} cases${allowed ? `, and ${allowed} are known` : ""}. ${HELP[problem]} See docs/ACTION_FLAGS.md.\n${cases
            .slice(0, 6)
            .map((one) => `    ${one}`)
            .join("\n")}`,
        ]
      : [];
  });
}

/** Known gaps that got smaller, so that none of them can come back unseen. */
function mended(kind: RecordKind, found: Awaited<ReturnType<typeof findProblems>>["found"]) {
  return KNOWN_GAPS.filter(({ gap }) => gap.startsWith(`${kind}.`)).flatMap(({ count, gap }) => {
    const now = found.get(gap)?.cases.length ?? 0;
    return now < count ? [`${gap}: ${count} are listed, ${now} are left`] : [];
  });
}

describe("What a screen offers is what the server accepts", () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "setTimeout"] });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  test.each(RECORD_KINDS)(
    "%s",
    async (kind) => {
      const { answers, found, lostNotices, offeredIds } = await findProblems(kind);
      const known = new Set([
        ...Object.keys(RECORD_ACTIONS[kind]),
        ...Object.keys(ACTIONS_WITHOUT_A_SAVE[kind]),
      ]);
      expect(
        [...offeredIds].filter((id) => !known.has(id)),
        `The ${kind} screen offers an action this test does not know. Add it to recordActions.ts with the save it ends in. See docs/ACTION_FLAGS.md.`
      ).toEqual([]);
      expect(
        Object.keys(RECORD_ACTIONS[kind]).filter((id) => !offeredIds.has(id)),
        `Nobody was offered this ${kind} action, so it was not checked. Add the state that shows it to world.fixture.ts, or remove the action from recordActions.ts.`
      ).toEqual([]);
      expect([...lostNotices].sort()).toEqual([]);
      expect(report(found).join("\n\n")).toBe("");
      expect(
        mended(kind, found),
        "Well done. Lower these counts in actionParity/knownGaps.ts, or take the entry out at 0."
      ).toEqual([]);
      await expect(
        answers,
        `The server lets other people do something with a ${kind} than before, or in another state. By mistake? Mend the rule the save asks. On purpose? Run this test with -u, read the change in actionParity/answers/${kind}.txt line by line, and commit it. See docs/ACTION_FLAGS.md.`
      ).toMatchFileSnapshot(`./answers/${kind}.txt`);
    },
    60_000
  );
});
