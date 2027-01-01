import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { MutationCtx } from "@convex/_generated/server";
import betterAuthSchema from "@convex/betterAuth/schema";
import crons from "@convex/crons";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import aggregateTest from "@convex-dev/aggregate/test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { fromAny } from "@total-typescript/shoehorn";
import type { FunctionReference } from "convex/server";
import { makeFunctionReference } from "convex/server";
import type { Value } from "convex/values";
import { convexTest } from "convex-test";
import { isRuntimeObject } from "@/lib/runtimeValues";
import {
  type CompanyClient,
  type CompanyOffice,
  fillCompany,
} from "../../../config/e2e/signed-in/company";
import { TARGET_ID } from "../../../config/e2e/signed-in/environment";
import { e2eStaffEmail, loadE2eStaffProfiles } from "../../../e2e/fixtures/staffProfiles";
import type { E2eSeedResult } from "../../../e2e/helpers/seed";
import {
  answerDatabaseCallsTogether,
  connectFlowBackend,
  FlowConnections,
  setScheduledWait,
} from "../flowBackend";
import type { Anything, AnythingByName } from "./anything";
import { flowElapsed, passTime, resetClock } from "./clock";
import { inTheirRuntime } from "./convexRuntime";
import { connectStorage } from "./network";
import type { Person } from "./tab";

const WRONG_KIND = /is not a mutation|is an action|Expected a.* (?:mutation|action)/i;

/**
 * The backend of a flow: the real functions on a database in memory, with the staff and the fixtures
 * that a signed-in run seeds, and the same made-up company. It is filled once and put back as it was
 * before each flow, so no flow sees what another one saved.
 */
const CONVEX = join(import.meta.dirname, "../../../convex");
const SITE = "https://flow.convex.site";
const TARGET = TARGET_ID;
const REVISION = "flows";
const RUN = "00000000-0000-4000-8000-000000000000";
/** A save is on its way for a moment, so what the page shows meanwhile is there to see. */
const SAVE_MS = 10;
const SCHEDULED_WAIT_MS = 40;
/** Longer than any function waits that a save schedules, except the ones that look again next day. */
const SCHEDULED_MS = 5 * 60_000;
const PAYMENT_SECRET = "flow-payment-secret";

/** What the backend's functions read from their environment, as config/e2e/signed-in sets it. */
export const BACKEND_ENVIRONMENT = {
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  BETTER_AUTH_URL: "http://localhost:4300",
  CONVEX_SITE_URL: SITE,
  E2E_PROVISIONING_TARGET: "development",
  E2E_SEED_SECRET: "flow-seed-secret",
  E2E_STAFF_PASSWORD: "flow-staff-password",
  E2E_TARGET_ID: TARGET,
  ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  OFFICE_CHECK_IN_GATEWAY_SECRET: "flow-office-secret",
  OPERATIONAL_CONTROL_SOURCE_REVISION: REVISION,
  OPERATIONAL_CONTROL_TARGET_ID: TARGET,
  PAYMENT_MUTATION_SECRET: PAYMENT_SECRET,
  SITE_URL: "http://localhost:4300",
  VERCEL_ENV: "development",
} as const;

const turn = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

/** Turns a running function gets at most: one that waits for a clock of its own goes on when time does. */
const MOST_TURNS = 4000;

/**
 * A scheduled function has no caller to wait for, so the backend rests once many turns bring nothing and
 * none runs. On a busy computer one takes longer, and time that went on without it would pass over what
 * it schedules: the company then lacked a total in some runs.
 */
async function backendRests(isRunning: () => boolean) {
  for (let turns = 0; turns < 40 || (turns < MOST_TURNS && isRunning()); turns += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one turn after another.
    await turn();
  }
}

type ProfileArgs = Parameters<CompanyOffice["runInternal"]>[1];

type StoredDocuments = AnythingByName;
interface Database {
  _documents: StoredDocuments;
  /** What patches/convex-test looks rows up by. It is made anew from the rows when it is empty. */
  _idsByString: Map<string, object>;
  _lastCreationTime: number;
  _nextDocId: number;
  _storage: Record<string, Blob>;
  _tableIds: Map<string, Set<string>>;
}
interface Runs {
  run: <Answer>(work: () => Promise<Answer>) => Promise<Answer>;
}

interface Inside {
  components: Record<string, { db: Database }>;
  scheduler: {
    anyFunctionsRunning: () => boolean;
    finishInProgressScheduledFunctions: () => Promise<void>;
  };
  /** The last save's own time. One that lies ahead would hold back whatever the next save schedules. */
  transactionManager: { _lastCommitTs: bigint };
}

/** convex-test keeps its databases to itself. The context it runs a call in holds them. */
async function insideOf(backend: Runs) {
  let inside: Inside | null = null;
  const { run } = AsyncLocalStorage.prototype;
  function watched<Store, Result, Args extends unknown[]>(
    this: AsyncLocalStorage<Store>,
    store: Store,
    work: (...args: Args) => Result,
    ...args: Args
  ) {
    if (isRuntimeObject(store) && "components" in store) {
      inside ??= fromAny<Inside, object>(store);
    }
    return run.call(this, store, () => work(...args));
  }
  AsyncLocalStorage.prototype.run = fromAny<typeof run, unknown>(watched);
  try {
    await backend.run(() => Promise.resolve());
  } finally {
    AsyncLocalStorage.prototype.run = run;
  }
  // SAFETY: the function above sets it while `backend.run` runs, which the checker does not follow.
  const found = inside as Inside | null;
  if (!found) {
    throw new Error("convex-test no longer keeps its databases where flows look for them");
  }
  return found;
}

/** Documents are replaced and never changed, so a copy of the lists is a copy of the database. */
function keep(databases: readonly Database[]) {
  const kept = databases.map((db) => ({
    _documents: { ...db._documents },
    _lastCreationTime: db._lastCreationTime,
    _nextDocId: db._nextDocId,
    _storage: { ...db._storage },
    _tableIds: new Map([...db._tableIds].map(([table, ids]) => [table, new Set(ids)])),
  }));
  const moment = flowElapsed();
  return () => {
    resetClock(moment);
    for (const [index, db] of databases.entries()) {
      const copy = kept[index];
      if (copy) {
        Object.assign(db, {
          ...copy,
          _documents: { ...copy._documents },
          _idsByString: new Map(),
          _storage: { ...copy._storage },
          _tableIds: new Map([...copy._tableIds].map(([table, ids]) => [table, new Set(ids)])),
        });
      }
    }
  };
}

let opened: FlowCompany | null = null;
export const flowCompany = () => {
  if (!opened) {
    throw new Error("The company is not there yet");
  }
  return opened;
};

export interface FlowCompany {
  /** Puts the database and the time back: with the made-up company, or with the staff and fixtures alone. */
  begin: (withCompany: boolean) => Promise<void>;
  connect: (role: string) => Person;
  read: <Result>(work: (ctx: MutationCtx) => Promise<Result>) => Promise<Result>;
  runInternal: (path: string, args: ProfileArgs) => Promise<Anything>;
  seed: E2eSeedResult;
}

const betterAuthModules = import.meta.glob([
  "../../../convex/betterAuth/**/*.ts",
  "!../../../convex/betterAuth/**/*.test.ts",
]);

export async function openCompany(onFailure: (line: string) => void): Promise<FlowCompany> {
  const backend = convexTest({ modules: inTheirRuntime(modules, CONVEX), schema });
  backend.registerComponent(
    "betterAuth",
    betterAuthSchema,
    inTheirRuntime(betterAuthModules, import.meta.dirname)
  );
  rateLimiterTest.register(backend);
  aggregateTest.register(backend, "sacredBharatLeaderboardRanks");
  answerDatabaseCallsTogether();
  const { components, scheduler, transactionManager } = await insideOf(backend);
  const databases = Object.values(components).map(({ db }) => db);
  const root = components[""].db;
  connectStorage({
    // An address in the test storage names a file by its content, and the app may ask by id.
    read: async (name) => {
      const files = await backend.run(({ db }) => db.system.query("_storage").collect());
      const file = files.find(({ _id, sha256 }) => name === _id || name === sha256);
      return file ? (root._storage[file._id] ?? null) : null;
    },
    store: (blob) => backend.run(({ storage }) => storage.store(blob)),
  });

  const runScheduled = async (name: string, args: Record<string, Value>) => {
    const reference = makeFunctionReference<"mutation">(name);
    try {
      await backend.mutation(fromAny<FunctionReference<"mutation">, unknown>(reference), args);
    } catch (caught) {
      if (!WRONG_KIND.test(String(caught))) {
        throw caught;
      }
      await backend.action(fromAny<FunctionReference<"action">, unknown>(reference), args);
    }
  };
  const runInternal = async (path: string, args: ProfileArgs) => {
    const mutation = makeFunctionReference<"mutation">(path);
    return await backend.mutation(fromAny<FunctionReference<"mutation">, unknown>(mutation), args);
  };
  // A new deployment runs these at once, on tables that are still empty. They start the running totals.
  for (const { args, name, schedule } of Object.values(crons.crons)) {
    if (schedule.type === "interval") {
      const [given] = fromAny<[Record<string, Value>], typeof args>(args);
      // biome-ignore lint/performance/noAwaitInLoops: one at a time, as the first run would.
      await runScheduled(name, given);
    }
  }
  const seed: E2eSeedResult = await backend.action(
    fromAny<FunctionReference<"action">, unknown>(
      makeFunctionReference<"action">("crm/e2eSeedActions:run")
    ),
    { runId: RUN, targetId: TARGET }
  );
  const staff = await backend.run(({ db }) => db.query("staffUsers").collect());
  const accounts = new Map(staff.map(({ authUserId, email }) => [email, authUserId ?? ""]));
  const personOf = (role: string) => {
    const email = e2eStaffEmail(role);
    const subject = (accounts.get(email) ?? "").split("|").at(-1) ?? "";
    const profile = loadE2eStaffProfiles().find(({ key }) => key === role);
    return backend.withIdentity({
      email,
      emailVerified: true,
      issuer: SITE,
      name: profile?.name ?? role,
      subject,
      tokenIdentifier: `${SITE}|${subject}`,
    });
  };
  // What a save leaves for the backend to do a moment later is part of the made-up data too.
  const finishScheduled = () =>
    passTime(SCHEDULED_MS, () => backendRests(() => scheduler.anyFunctionsRunning()));
  await finishScheduled();
  const putBackFixtures = keep(databases);

  const office: CompanyOffice = {
    paymentSecret: PAYMENT_SECRET,
    revision: REVISION,
    runInternal: async (path, args) => {
      await runInternal(path, args);
    },
    signIn: async (role) => {
      const person = personOf(role);
      await person.mutation(
        fromAny<FunctionReference<"mutation">, unknown>(
          makeFunctionReference<"mutation">("authSync:syncMyPortalAccess")
        ),
        {}
      );
      return fromAny<CompanyClient, typeof person>(person);
    },
    staffIds: new Map(seed.profiles.map(({ key, staffId }) => [key, staffId])),
    upload: async (_address, file) => await backend.run(({ storage }) => storage.store(file)),
  };
  await fillCompany(office);
  await finishScheduled();
  const putBackCompany = keep(databases);
  setScheduledWait(SCHEDULED_WAIT_MS);
  const connections = new FlowConnections();

  opened = {
    begin: async (withCompany) => {
      // What the last flow's saves still do would land in the next one's database.
      await scheduler.finishInProgressScheduledFunctions();
      (withCompany ? putBackCompany : putBackFixtures)();
      transactionManager._lastCommitTs = 0n;
      await connections.refreshScheduled();
    },
    connect: (role) => {
      const person = personOf(role);
      return {
        backend: connectFlowBackend(person, { connections, onFailure, saveTakes: SAVE_MS }),
        fetchSite: (path, init) => person.fetch(path, init),
        hearScheduled: () => connections.refreshScheduled(),
        isBusy: () => scheduler.anyFunctionsRunning(),
        role,
      };
    },
    read: (work) => backend.run(work),
    runInternal,
    seed,
  };
  return opened;
}
