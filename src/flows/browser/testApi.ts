import { fromAny } from "@total-typescript/shoehorn";
import { isRuntimeFunction, isRuntimeString } from "@/lib/runtimeValues";
import type { Anything, AnythingByName } from "./anything";
import { expect, setWorld, takeSoftFaults } from "./expect";
import { type ContextOptions, FlowContext, type FlowWorld } from "./tab";

const TAKEN_FIXTURES = /^[^(]*\(\s*\{([^}]*)\}/;
const NAME_END = /[:=]/;

/**
 * `@playwright/test` for a flow: the part of it the specs use, on the page held in memory. The same
 * spec runs here and, with `bun run test:e2e:signed-in`, in a real browser.
 */
type Fixtures = AnythingByName;
type Body = (fixtures: Fixtures, info: FlowInfo) => Promise<void> | void;
type Use = (value: Anything) => Promise<void>;
type Fixture = ((given: Fixtures, use: Use, info: FlowInfo) => Promise<void>) | [Fixture, object];
interface Hook {
  body: Body;
  when: "afterEach" | "beforeAll" | "beforeEach";
}

interface FlowInfo {
  annotations: unknown[];
  attach: (name: string, content: { body?: string }) => Promise<void>;
  outputPath: (name: string) => string;
  project: { name: string };
  setTimeout: () => void;
  title: string;
}

interface Suite {
  hooks: Hook[];
  isSerial: boolean;
  parent: Suite | null;
  skipped: string | null;
  title: string;
}

interface Case {
  body: Body;
  fixtures: Record<string, Fixture>;
  suite: Suite;
  title: string;
}

/** One or, in a serial suite, several tests that share a database and run in order. */
export interface SpecFlow {
  cases: Case[];
  file: string;
  name: string;
}

export interface SpecResult {
  attached: Record<string, string>;
  steps: number;
}

class Skipped extends Error {}

const root: Suite = { hooks: [], isSerial: false, parent: null, skipped: null, title: "" };
let suite = root;
let file = "";
let running: { info: FlowInfo; path: string[] } | null = null;
let flows: SpecFlow[] = [];
const serialFlows = new Map<Suite, SpecFlow>();

/** Runs a spec file's own code, which names its tests, and returns them. */
export async function collectSpecs(path: string, label: string) {
  file = label;
  flows = [];
  suite = root;
  await import(path);
  if (flows.length === 0) {
    throw new Error(`${label} holds no test`);
  }
  return flows;
}

const serialSuite = (from: Suite | null): Suite | null =>
  from === null || from.isSerial ? from : serialSuite(from.parent);
const titlesOf = (from: Suite | null): string[] =>
  from?.title ? [...titlesOf(from.parent), from.title] : [];

function describe(title: string, body: () => void, isSerial = false) {
  const parent = suite;
  suite = { hooks: [], isSerial, parent, skipped: null, title };
  body();
  suite = parent;
}

function add(title: string, body: Body, fixtures: Record<string, Fixture>) {
  const one: Case = { body, fixtures, suite, title };
  const serial = serialSuite(suite);
  const known = serial && serialFlows.get(serial);
  if (known) {
    known.cases.push(one);
    return;
  }
  const names = serial ? titlesOf(serial) : [...titlesOf(suite), title];
  const flow = { cases: [one], file, name: `${file} › ${names.join(" › ")}` };
  flows.push(flow);
  if (serial) {
    serialFlows.set(serial, flow);
  }
}

const now = () => {
  if (!running) {
    throw new Error("No test is running");
  }
  return running;
};

async function step(title: string, body: () => Anything) {
  const { path } = now();
  path.push(title);
  const value = await body();
  // Left in place by a failure, so that its message can say where it happened.
  path.pop();
  return value;
}

function skip(condition?: Anything, reason?: string) {
  const isMet =
    condition === undefined || (isRuntimeFunction(condition) ? false : Boolean(condition));
  if (running) {
    if (isMet) {
      throw new Skipped(reason ?? "skipped");
    }
  } else if (isMet) {
    suite.skipped = reason ?? "skipped";
  }
}

const hook = (when: Hook["when"]) => (body: Body) => {
  suite.hooks.push({ body, when });
};

function makeTest(fixtures: Record<string, Fixture>) {
  const test = (title: string, given: AnythingByName | Body, body?: Body) =>
    add(
      title,
      isRuntimeFunction(given) ? fromAny<Body, unknown>(given) : fromAny<Body, unknown>(body),
      fixtures
    );
  const suiteApi = Object.assign((title: string, body: () => void) => describe(title, body), {
    configure: ({ mode }: { mode?: string }) => {
      suite.isSerial = mode === "serial";
    },
    serial: (title: string, body: () => void) => describe(title, body, true),
  });
  return Object.assign(test, {
    afterEach: hook("afterEach"),
    beforeAll: hook("beforeAll"),
    beforeEach: hook("beforeEach"),
    describe: suiteApi,
    expect,
    extend: (more: Record<string, Fixture>) => makeTest({ ...fixtures, ...more }),
    info: () => now().info,
    setTimeout: () => undefined,
    skip,
    step,
    use: () => undefined,
  });
}

export const test = makeTest({});
// biome-ignore lint/performance/noBarrelFile: a spec takes `expect` and `test` from one module.
export { expect } from "./expect";
/** Specs that need a real browser are not collected here, so these only keep an import whole. */
export const chromium = {};
export const devices = {};
export const defineConfig = <Config>(config: Config) => config;

class FlowBrowser {
  readonly contexts: FlowContext[] = [];
  private readonly world: FlowWorld;
  constructor(world: FlowWorld) {
    this.world = world;
  }
  newContext(options: ContextOptions = {}) {
    const context = new FlowContext(this.world, options);
    this.contexts.push(context);
    return Promise.resolve(context);
  }
  async newPage(options?: ContextOptions) {
    return await (await this.newContext(options)).newPage();
  }
}

/** The fixtures a function takes apart in its first argument, as Playwright itself reads them. */
function namesTaken(body: Anything) {
  const [, list = ""] = TAKEN_FIXTURES.exec(String(body)) ?? [];
  return list
    .split(",")
    .map((part) => part.split(NAME_END)[0]?.trim() ?? "")
    .filter(Boolean);
}

async function withFixtures(
  names: string[],
  { fixtures, given, info }: { fixtures: Record<string, Fixture>; given: Fixtures; info: FlowInfo },
  body: () => Promise<void>
): Promise<void> {
  const [name, ...others] = names;
  if (name === undefined) {
    await body();
    return;
  }
  const next = () => withFixtures(others, { fixtures, given, info }, body);
  if (name in given) {
    await next();
    return;
  }
  const entry = fixtures[name];
  if (!entry) {
    throw new Error(`Flows have no fixture ${name}`);
  }
  const make = Array.isArray(entry) ? entry[0] : entry;
  await withFixtures(namesTaken(make), { fixtures, given, info }, async () => {
    // SAFETY: only the outer entry of a fixture is a pair.
    await (make as Exclude<Fixture, [Fixture, object]>)(
      given,
      async (value) => {
        given[name] = value;
        await next();
      },
      info
    );
  });
}

const hooksOf = (from: Suite | null, when: Hook["when"]): Body[] =>
  from
    ? [
        ...hooksOf(from.parent, when),
        ...from.hooks.filter((each) => each.when === when).map(({ body }) => body),
      ]
    : [];
const skippedBy = (from: Suite | null): string | null =>
  from ? (from.skipped ?? skippedBy(from.parent)) : null;

async function runCase(one: Case, world: FlowWorld, attached: Record<string, string>) {
  const info: FlowInfo = {
    annotations: [],
    attach: (name, { body }) => {
      attached[name] = `${attached[name] ? `${attached[name]}\n` : ""}${body ?? ""}`;
      return Promise.resolve();
    },
    outputPath: (name) => `/tmp/${name}`,
    project: { name: "flows" },
    setTimeout: () => undefined,
    title: one.title,
  };
  running = { info, path: [] };
  const browser = new FlowBrowser(world);
  const given: Fixtures = { browser, browserName: "chromium" };
  let context: FlowContext | null = null;
  interface FixturesByName {
    [name: string]: Fixture;
  }
  const own: FixturesByName = {
    context: async (_given, use) => {
      context ??= await browser.newContext();
      await use(context);
    },
    page: async ({ context: opened }, use) =>
      use(await fromAny<FlowContext, Anything>(opened).newPage()),
  };
  // `page` takes its context through the same door as a spec's own fixtures.
  Object.defineProperty(own.page, "toString", { value: () => "({ context })" });
  const fixtures = { ...own, ...one.fixtures };
  takeSoftFaults();
  try {
    const bodies = [...hooksOf(one.suite, "beforeEach"), one.body];
    const names = [...new Set(bodies.flatMap(namesTaken))];
    await withFixtures(names, { fixtures, given, info }, async () => {
      for (const body of bodies) {
        // biome-ignore lint/performance/noAwaitInLoops: hooks run before their test.
        await body(given, info);
      }
      for (const body of hooksOf(one.suite, "afterEach")) {
        // biome-ignore lint/performance/noAwaitInLoops: one after another, as Playwright runs them.
        await body(given, info);
      }
    });
    const [fault] = takeSoftFaults();
    if (fault) {
      throw fault;
    }
  } catch (caught) {
    if (caught instanceof Skipped) {
      throw new Error(`Skipped, and a required flow may not be: ${caught.message}`, {
        cause: caught,
      });
    }
    const error = caught instanceof Error ? caught : new Error(String(caught), { cause: caught });
    const where = [...(running?.path ?? [])];
    error.message = `${one.title}${where.map((title) => ` › ${title}`).join("")}\n${error.message}`;
    throw error;
  } finally {
    let steps = 0;
    for (const opened of browser.contexts) {
      steps += opened.steps;
      for (const tab of opened.tabs.slice()) {
        // biome-ignore lint/performance/noAwaitInLoops: closing two at once mixes up their state.
        await tab.close().catch(() => undefined);
      }
    }
    attached.steps = String(Number(attached.steps ?? 0) + steps);
    running = null;
  }
}

/** Runs one flow on a world of its own. Throws what the first failing test threw. */
export async function runSpecFlow(flow: SpecFlow, world: FlowWorld): Promise<SpecResult> {
  const attached: Record<string, string> = {};
  setWorld(world);
  for (const [index, one] of flow.cases.entries()) {
    const reason = skippedBy(one.suite);
    if (reason !== null) {
      throw new Error(
        `Skipped, and a required flow may not be: ${isRuntimeString(reason) ? reason : ""}`
      );
    }
    if (index === 0) {
      for (const body of hooksOf(one.suite, "beforeAll")) {
        // biome-ignore lint/performance/noAwaitInLoops: hooks run in order.
        await body({}, fromAny<FlowInfo, object>({}));
      }
    }
    // A serial suite is one story, told in order.
    await runCase(one, world, attached);
  }
  return { attached, steps: Number(attached.steps ?? 0) };
}
