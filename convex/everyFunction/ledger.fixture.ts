import { fromAny } from "@total-typescript/shoehorn";
import { convexToJson, type Value } from "convex/values";
import type { TableNames } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { hasOwnKey, isRuntimeNumber, isRuntimeObject, isRuntimeString } from "../lib/runtimeValues";
import schema from "../schema";
import type { Inputs } from "./calls.fixture";
import type { Company } from "./company.fixture";
import { ask, type BackendFunction } from "./everyFunction.fixture";
import { currentMoment } from "./moment.fixture";

/** A stored row of any table, read by field name. */
type Row = Record<string, Value | undefined> & { _id: string };
type Rows = Map<string, Row>;
type Labels = ReadonlyMap<string, string>;

const TABLES = Object.keys(schema.tables).filter((name): name is TableNames =>
  hasOwnKey(schema.tables, name)
);
/** Tables that follow others by themselves. Their own tests check what is in them. */
const FOLLOWERS =
  /^(?:crmMetric|crmListSearch|notificationTargetCounts|notificationReadTargetCounts|queryCommercialProjection|proposalAttachmentSummary|invoiceOutstandingProjection|portalNavigationActivity$|notificationEmailDeliveries|notificationEmailEvent|operationalEffectReceipts|e2e)/;
/** These tell what was, so they may name what is gone. */
const LOGS = new Set<string>(["activityLogs", "notificationEmailOutbox"]);
/** The field a person would call the row by, the best one first. */
const NAMES = [
  "name",
  "fullName",
  "clientName",
  "queryCode",
  "proposalCode",
  "jobCode",
  "invoiceNumber",
  "pnrCode",
  "title",
  "category",
  "fileName",
  "key",
] as const;
const MAX_FOLLOW_UPS = 120;
const WRITES = /insert|shallowMerge|replace|remove/;
const FIRST_MOMENT = Date.parse("2020-01-01");
const LAST_MOMENT = Date.parse("2040-01-01");
const LONGEST_FIRST = [...TABLES].sort((left, right) => right.length - left.length);
const ID = new RegExp(`[0-9]{4,}(${LONGEST_FIRST.join("|")}|_storage)\\b`, "g");
const ISO = /\b20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z/g;
const HASH = /\b[0-9a-f]{32,64}\b/g;
/** Made up on the way, so each new function of the backend would change all that come after it. */
/** What is encrypted reads differently each time: its start value, its seal and the locked text. */
const LOCKED = /[\w+/]{22}==:[\w+/]{22}==:[\w+/]+={0,2}/g;
const MADE_UP_ID = /\b(cit_)?10000000-?0000-?4000-?8000-?[0-9]{12}\b/g;
const INVITE_CODE = /\b[A-Z2-9]{26}\b/g;
const CURSOR = /cursor$/i;
const MOMENT = /\b1[0-9]{12}\b/g;

const isNow = (time: number) => Math.abs(time - currentMoment()) < 1000;

/** Every row the company holds before a call, so that a call can be compared with it. */
export async function readEverything(company: Company) {
  const before = new Map<string, Rows>();
  const labels = new Map<string, string>();
  const waiting = await company.t.run(async (ctx) => {
    await Promise.all(TABLES.map(async (table) => before.set(table, await rowsIn(ctx, table))));
    const files = await storedFiles(ctx);
    for (const [index, id] of files.entries()) {
      labels.set(id, `<stored file #${index + 1}>`);
    }
    return (await ctx.db.system.query("_scheduled_functions").collect()).map(({ _id }) => _id);
  });
  for (const [table, rows] of before) {
    for (const [index, row] of [...rows.values()].entries()) {
      const field = NAMES.find((name) => isRuntimeString(row[name]) && row[name]);
      // Followers are written side by side, so which of them comes first is luck.
      const number = FOLLOWERS.test(table) ? "row" : `#${index + 1}`;
      labels.set(row._id, `<${table} ${field ? String(row[field]) : number}>`);
    }
  }
  return { before, labels, waiting: waiting.map(String) };
}
interface Everything extends Awaited<ReturnType<typeof readEverything>> {
  /** Scheduled functions that this test does not run. The change record runs them all. */
  leftOut?: RegExp;
}

async function rowsIn({ db }: Pick<MutationCtx, "db">, table: TableNames): Promise<Rows> {
  const rows = fromAny<Row[], unknown>(await db.query(table).collect());
  return new Map(rows.map((row) => [row._id, row]));
}

const storedFiles = async ({ db }: Pick<MutationCtx, "db">) =>
  (await db.system.query("_storage").collect()).map(({ _id }) => String(_id));

/** The rows of a list or of one page of a list. */
export function rowsOf(answer: Value): Value[] | null {
  if (Array.isArray(answer)) {
    return answer;
  }
  const page = isRuntimeObject(answer) && "page" in answer ? answer.page : null;
  return Array.isArray(page) ? page : null;
}

/** Text as a person would write it: no ids, codes or moments, so it is the same on every run. */
export const plainText = (text: string, labels: Labels) =>
  text
    .replace(ID, (id, table: string) => labels.get(id) ?? `<new ${table}>`)
    .replace(LOCKED, "<locked text>")
    .replace(HASH, "<hash>")
    .replace(MADE_UP_ID, (_id, kind = "") => `${kind}<made-up id>`)
    .replace(INVITE_CODE, "<invite code>")
    .replace(ISO, (time) => (isNow(Date.parse(time)) ? "now" : time))
    .replace(MOMENT, (time) => (isNow(Number(time)) ? "now" : time));

export function plain(value: Value, labels: Labels): Value {
  if (isRuntimeString(value)) {
    return plainText(value, labels);
  }
  if (isRuntimeNumber(value) && value > FIRST_MOMENT && value < LAST_MOMENT) {
    return isNow(value) ? "now" : new Date(value).toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => plain(item, labels));
  }
  if (value instanceof ArrayBuffer) {
    return `<${value.byteLength} bytes>`;
  }
  if (isRuntimeObject(value)) {
    const fields = Object.entries(value)
      .filter(([field, item]) => !field.startsWith("_") && item !== undefined)
      .map(([field, item]): [string, Value] => [
        plainText(field, labels),
        // Where a list continues holds the storing order in its own code.
        CURSOR.test(field) && isRuntimeString(item) ? "<place>" : plain(item, labels),
      ])
      .sort(([left], [right]) => (left < right ? -1 : 1));
    return Object.fromEntries(fields);
  }
  return value;
}

const written = (value: Value | undefined, labels: Labels) =>
  value === undefined ? "none" : JSON.stringify(plain(value, labels));

/** Only the parts of a row that a call changed. */
const changedFields = (before: Row, after: Row, labels: Labels) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .sort()
    .filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]))
    .map(
      (field) => `${field}: ${written(before[field], labels)} -> ${written(after[field], labels)}`
    )
    .join("; ");

/** A new row in full, or for a notice and an email who gets it and what it says. */
function newRow(table: string, row: Row, labels: Labels) {
  const text = (field: string) => plainText(String(row[field] ?? ""), labels);
  if (table === "notifications") {
    const reader = text("recipientStaffId") || text("recipientRole") || text("recipientUserId");
    return `notice to ${reader}: ${text("title")}: ${text("body")}`;
  }
  if (table === "notificationEmailOutbox") {
    const words = [text("title"), text("body")].filter(Boolean).join(": ");
    return `email to ${text("recipient")}: ${words}`;
  }
  return `${table} ${written(fromAny<Value, Row>(row), labels)}`;
}

function tableChanges(table: string, known: Rows, rows: Rows, labels: Labels) {
  const gone = [...known.keys()].filter((id) => !rows.has(id)).map((id) => `  - ${labels.get(id)}`);
  const lines = [...rows.values()].flatMap((row) => {
    const old = known.get(row._id);
    if (!old) {
      return [`  + ${newRow(table, row, labels)}`];
    }
    const fields = changedFields(old, row, labels);
    return fields ? [`  ~ ${labels.get(row._id)} ${fields}`] : [];
  });
  const all = [...gone, ...lines].sort();
  return FOLLOWERS.test(table) && all.length > 0 ? [`  * ${table} follows`] : all;
}

/** Notes the tables that are written to until `stop` is called. */
function watchWrites() {
  const touched = new Set<string>();
  const { Convex: runtime } = fromAny<
    { Convex: { asyncSyscall: (op: string, json: string) => Promise<string> } },
    typeof globalThis
  >(globalThis);
  const own = Object.getOwnPropertyDescriptor(runtime, "asyncSyscall");
  if (!own?.get) {
    throw new Error("convex-test no longer exposes asyncSyscall as a getter: update this fixture");
  }
  Object.defineProperty(runtime, "asyncSyscall", {
    configurable: true,
    get() {
      const syscall: typeof runtime.asyncSyscall = own.get?.call(runtime);
      return (op: string, json: string) => {
        if (WRITES.test(op)) {
          touched.add(JSON.parse(json).table);
        }
        return syscall(op, json);
      };
    },
  });
  return { stop: () => Object.defineProperty(runtime, "asyncSyscall", own), touched };
}

/** Ends a transaction that did what it should, so that none of it is kept. */
const UNDO = "The call worked and is undone";

/**
 * Runs one mutation, and what it schedules for now, then says what changed and undoes it all. An
 * action it schedules is named with its inputs and not run: it would reach outside. Without
 * `everything` it only finds out whether the call is allowed.
 */
export async function changesOf(
  company: Company,
  who: string | null,
  { args, called }: { args: Inputs; called: BackendFunction },
  everything: Everything | null
) {
  const person = who === null ? company.t : company.as(who);
  const lines: string[] = [];
  const { stop, touched } = watchWrites();
  try {
    await person.run(async (ctx) => {
      const answer = await ask(ctx.runMutation, called.id, args);
      if (everything) {
        const { before, labels } = everything;
        lines.push(`  answers ${written(answer, labels)}`);
        lines.push(...(await followUps(ctx, everything)));
        for (const table of TABLES.filter((name) => touched.has(name))) {
          // biome-ignore lint/performance/noAwaitInLoops: one table after another keeps the order
          const rows = await rowsIn(ctx, table);
          lines.push(...tableChanges(table, before.get(table) ?? new Map(), rows, labels));
        }
        lines.push(...(await lostEnds(ctx, everything, touched)));
        const files = new Set(await storedFiles(ctx));
        const erased = [...labels].filter(([id]) => id.endsWith("_storage") && !files.has(id));
        lines.push(...erased.map(([, label]) => `  - ${label}`));
      }
      throw new Error(UNDO);
    });
  } catch (caught) {
    if (!(caught instanceof Error && caught.message === UNDO)) {
      throw caught;
    }
  } finally {
    stop();
  }
  return lines;
}

const idsIn = (value: Value | undefined) =>
  value === undefined ? [] : (JSON.stringify(convexToJson(value)).match(ID) ?? []);

/** Fields that still name a row that this call deleted. A log may; for the rest it is a lost end. */
async function lostEnds(
  ctx: Pick<MutationCtx, "db">,
  { before, labels }: Everything,
  touched: ReadonlySet<string>
) {
  const now = new Map<string, Rows>();
  const rowsOfTable = async (table: TableNames) => {
    const rows = now.get(table) ?? (await rowsIn(ctx, table));
    now.set(table, rows);
    return rows;
  };
  const gone = new Set<string>();
  for (const table of TABLES.filter((name) => touched.has(name))) {
    // biome-ignore lint/performance/noAwaitInLoops: one table after another keeps the order
    const left = await rowsOfTable(table);
    const old = [...(before.get(table)?.keys() ?? [])];
    old.filter((id) => !left.has(id)).map((id) => gone.add(id));
  }
  if (gone.size === 0) {
    return [];
  }
  const lines = new Set<string>();
  for (const table of TABLES.filter((name) => !(FOLLOWERS.test(name) || LOGS.has(name)))) {
    // biome-ignore lint/performance/noAwaitInLoops: one table after another keeps the order
    const fields = [...(await rowsOfTable(table)).values()].flatMap((row) =>
      Object.entries(row).flatMap(([field, value]) =>
        idsIn(value).map((id) => ({ field, id, of: labels.get(row._id) ?? `<new ${table}>` }))
      )
    );
    for (const { field, id, of } of fields.filter((each) => gone.has(each.id))) {
      lines.add(`  ! ${of} ${field} still names ${labels.get(id)}`);
    }
  }
  return [...lines].sort();
}

/** Runs the mutations that were scheduled for now, in order, and names what waits or goes outside. */
async function followUps(ctx: MutationCtx, { labels, leftOut, waiting }: Everything) {
  const lines: string[] = [];
  const seen = new Set(waiting);
  const run = new Set<string>();
  while (lines.length < MAX_FOLLOW_UPS) {
    // biome-ignore lint/performance/noAwaitInLoops: one can schedule the next
    const jobs = await ctx.db.system.query("_scheduled_functions").collect();
    const job = jobs.find(({ _id }) => !seen.has(_id));
    if (!job) {
      break;
    }
    seen.add(job._id);
    const id = job.name.replace(".js:", ":");
    if (leftOut?.test(id)) {
      continue;
    }
    const [inputs] = fromAny<[Inputs], unknown>(job.args);
    const call = `${id} ${written(fromAny<Value, Inputs>(inputs), labels)}`;
    const minutes = Math.round((job.scheduledTime - currentMoment()) / 60_000);
    if (run.has(call)) {
      continue;
    }
    run.add(call);
    if (minutes > 0) {
      lines.push(`  in ${minutes} min ${call}`);
      continue;
    }
    try {
      await ask(ctx.runMutation, id, inputs);
      lines.push(`  then ${call}`);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message.split("\n")[0] : String(caught);
      lines.push(
        message.startsWith("Expected a mutation function")
          ? `  sends ${call}`
          : `  then ${call} FAILS: ${message}`
      );
    }
  }
  return lines;
}
