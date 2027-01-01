import { performance } from "node:perf_hooks";
import { fromAny } from "@total-typescript/shoehorn";
import type { Value } from "convex/values";
import { beforeAll, expect, test } from "vitest";
import { ALL_ROLES } from "../crm/lib/rolePolicy";
import { isRuntimeString } from "../lib/runtimeValues";
import { checkAnswers } from "./answers.fixture";
import { freshInputs, type Inputs, moreReads, NOT_REACHED, ownFile } from "./calls.fixture";
import {
  type Company,
  CUSTOMER,
  LEAVER,
  ORGANIZER,
  OUTSIDE_MANAGER,
  SECOND_GUIDE,
  STRANGER,
} from "./company.fixture";
import { ask, type BackendFunction, everyFunction } from "./everyFunction.fixture";
import { changesOf, plain, plainText, readEverything, rowsOf } from "./ledger.fixture";
import { openCompanyAtWork } from "./operations.fixture";
import { compareWithRecord } from "./record.fixture";
import { checkSecrets } from "./secrets.fixture";

const NOBODY = "Signed out";
const CALLERS = [
  ...ALL_ROLES,
  SECOND_GUIDE,
  OUTSIDE_MANAGER,
  LEAVER,
  CUSTOMER,
  ORGANIZER,
  STRANGER,
  NOBODY,
];
const LONGEST_REFUSAL = 140;

/** A ConvexError keeps its words in `data`, any other error in its message. */
interface Refusal {
  data?: string | { message?: string };
  message: string;
}

/** Reads first, so that nothing an action deletes is missed by the next one. */
const LATE = /:(remove|delete|disconnect|decide|attachProof)/;

const isRole = (who: string) => ALL_ROLES.some((role) => role === who);

/** Few words for an answer. Two that differ get different letters, so a leak between roles shows. */
function answerWords(answer: Value) {
  if (answer === null) {
    return "nothing";
  }
  const rows = rowsOf(answer);
  return rows ? `${rows.length} rows` : "answered";
}

/**
 * An action that was let in and now waits for a service outside, which nobody answers here. It is
 * waiting when this process has nothing left to do, however long a busy machine takes to get there.
 */
const IDLE_MS = 300;
const realTimeout = globalThis.setTimeout;
async function outside() {
  let idle = 0;
  let last = performance.eventLoopUtilization();
  while (idle < IDLE_MS) {
    await new Promise((resolve) => realTimeout(resolve, 20));
    const now = performance.eventLoopUtilization();
    idle += now.idle - last.idle;
    last = now;
  }
  return null;
}

function refusal<Caught>(caught: Caught) {
  const { data, message } = fromAny<Refusal, Caught>(caught);
  const words = isRuntimeString(data) ? data : (data?.message ?? message);
  return words.split("\n")[0].slice(0, LONGEST_REFUSAL);
}

async function tryAs(company: Company, called: BackendFunction, who: string, inputs: Inputs) {
  const person = who === NOBODY ? company.t : company.as(who);
  const args = {
    ...(await freshInputs(company, called)),
    ...(await ownFile(company, called)),
    ...inputs,
  };
  if (called.kind === "mutation") {
    await changesOf(company, who === NOBODY ? null : who, { args, called }, null);
    return { answer: null, words: "done" };
  }
  const answer = await Promise.race([
    ask(person[called.kind], called.id, args),
    ...(called.kind === "action" ? [outside()] : []),
  ]);
  return { answer, words: called.kind === "query" ? answerWords(answer) : "done" };
}

interface Outcome {
  allowed: boolean;
  content: string;
  words: string;
}

/** Who gets what from one function: `2 rows: Accounts, Finance`. */
async function accessLines(
  company: Company,
  called: BackendFunction,
  labels: Map<string, string>,
  inputs: Inputs = {}
) {
  const groups = new Map<string, Outcome & { who: string[] }>();
  for (const who of CALLERS) {
    let outcome: Outcome;
    try {
      const { answer, words } = await tryAs(company, called, who, inputs);
      const content = called.kind === "query" ? JSON.stringify(plain(answer, labels)) : "";
      outcome = { allowed: true, content, words };
    } catch (caught) {
      outcome = { allowed: false, content: "", words: plainText(refusal(caught), labels) };
    }
    const key = `${outcome.words}|${outcome.content}`;
    const group = groups.get(key) ?? { ...outcome, who: [] };
    group.who.push(who);
    groups.set(key, group);
  }
  const named = [...groups.values()];
  const refused = named.filter(({ allowed }) => !allowed);
  const most = refused.reduce<(typeof refused)[number] | null>(
    (largest, group) => (group.who.length > (largest?.who.length ?? 1) ? group : largest),
    null
  );
  const letters = new Map<string, number>();
  const lines = named.map((group) => {
    const same = named.filter(({ words }) => words === group.words).length;
    const count = letters.get(group.words) ?? 0;
    letters.set(group.words, count + 1);
    const letter = same > 1 ? ` (${String.fromCharCode(97 + count)})` : "";
    const others = group.who.filter((who) => !isRole(who));
    const names =
      group.who.length - others.length === ALL_ROLES.length ? ["every role", ...others] : group.who;
    const reached = group === most ? "everyone else" : names.join(", ");
    return `  ${group.allowed ? "yes" : "no "} ${group.words}${letter}: ${reached}`;
  });
  return { lines, reached: named.some(({ allowed }) => allowed) };
}

/** One company for all three. The last one really runs the actions, so it stays the last. */
let shared: Company;
beforeAll(async () => {
  shared = await openCompanyAtWork();
}, 60_000);

test("every read answers with the same rows, amounts and dates as before", async () => {
  await checkAnswers(shared);
}, 120_000);

test("every function that takes a secret refuses a wrong one, also from an Admin", async () => {
  await checkSecrets(shared);
}, 120_000);

test("every public function answers and refuses the same people as before", async () => {
  const { labels } = await readEverything(shared);
  const functions = (await everyFunction()).filter(({ isPublic }) => isPublic);
  const late = ({ id, kind }: BackendFunction) => Number(kind === "action") + Number(LATE.test(id));
  const lines = new Map<string, string[]>();
  const unreached: string[] = [];
  const reachedAfterAll: string[] = [];
  for (const called of [...functions].sort((left, right) => late(left) - late(right))) {
    const { lines: found, reached } = await accessLines(shared, called, labels);
    lines.set(called.id, [`${called.id} (${called.kind})`, ...found]);
    if (!(reached || NOT_REACHED.has(called.id))) {
      unreached.push(`${called.id}: ${found.join(" |")}`);
    }
    if (reached && NOT_REACHED.has(called.id)) {
      reachedAfterAll.push(called.id);
    }
  }
  const byId = new Map(functions.map((called) => [called.id, called]));
  for (const { id, inputs, when } of moreReads(shared)) {
    const called = byId.get(id);
    if (called) {
      const { lines: found } = await accessLines(shared, called, labels, inputs);
      lines.get(id)?.push(`${id} when ${when} (${called.kind})`, ...found);
    }
  }
  const modules = new Map<string, string>();
  for (const { id } of functions) {
    const [area] = id.split(":");
    modules.set(area, `${modules.get(area) ?? ""}${lines.get(id)?.join("\n")}\n`);
  }
  expect
    .soft(
      unreached,
      "Nobody in the made-up company could use these. Say what to call them with in specialInputs of convex/everyFunction/calls.fixture.ts, or file the record they need in company.fixture.ts"
    )
    .toEqual([]);
  expect.soft(reachedAfterAll, "These work now: take them out of NOT_REACHED").toEqual([]);
  expect(compareWithRecord("access", modules)).toBe("");
}, 120_000);
