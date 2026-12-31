import { fromAny } from "@total-typescript/shoehorn";
import type { Anything } from "./anything";
import { installClock, ownTimers, realEvery, realNow } from "./clock";
import { hideWhatConvexLacks } from "./convexRuntime";
import type { KeptScreen } from "./screens";
import { installStandIns } from "./standIns";
import type { FlowWorld } from "./tab";
import {
  answerWith,
  forgetMadeFiles,
  installWindow,
  logged,
  showTabs,
  tellBackendApart,
} from "./window";

const OWN_CODE = /e2e\/|src\//;

// Everything the app, React or convex-test looks at while it loads has to be in place before them.
installClock();
installWindow();
installStandIns();
hideWhatConvexLacks();

const ROOT = process.cwd();
type Company = Awaited<ReturnType<typeof import("./company").openCompany>>;

interface Started {
  company: Company;
  flows: import("./testApi").SpecFlow[];
}

async function start(files: string[], styles: string): Promise<Started> {
  const [{ BACKEND_ENVIRONMENT, openCompany }, { collectSpecs }, { loadStyles }] =
    await Promise.all([import("./company"), import("./testApi"), import("./visibility")]);
  Object.assign(process.env, BACKEND_ENVIRONMENT, { E2E_STRICT: "1" });
  loadStyles(styles);
  const company = await openCompany((line) => logged("error", line));
  const { workflowFixtures } = company.seed;
  Object.assign(process.env, {
    E2E_CEMENT_HIDDEN_CLIENT: workflowFixtures.nonCementClientName,
    E2E_CEMENT_VISIBLE_CLIENT: workflowFixtures.cementClientName,
    E2E_INCOMPLETE_PROPOSAL_CLIENT: workflowFixtures.clientName,
  });
  const flows: Started["flows"] = [];
  for (const file of files) {
    // biome-ignore lint/performance/noAwaitInLoops: every worker numbers the flows in one order.
    flows.push(...(await collectSpecs(file, file.slice(`${ROOT}/e2e/specs/`.length))));
  }
  return { company, flows };
}

/** What the runner asks for: to load the specs, to run one flow, or to stop. */
interface Asked {
  files: string[];
  index: number;
  layout: boolean;
  styles: string;
  type: "run" | "start" | "stop";
}

/** What a worker tells the runner. */
export interface WorkerNews {
  attached?: Record<string, string>;
  error?: string;
  flows?: string[];
  index?: number;
  ms?: number;
  ok?: boolean;
  screen?: KeptScreen;
  steps?: number;
  type: "broken" | "done" | "ready" | "screen" | "up";
}

const say = (message: WorkerNews) => process.send?.(message);
const wordsOf = (caught: Anything) =>
  caught instanceof Error
    ? `${caught.message}\n${caught.stack
        ?.split("\n")
        .filter((line) => OWN_CODE.test(line))
        .slice(0, 6)
        .join("\n")}`
    : String(caught);

let started: Started | null = null;
let keepScreen: FlowWorld["keepScreen"];

async function run(index: number) {
  if (!started) {
    throw new Error("The worker has not started");
  }
  const { company, flows } = started;
  const flow = flows[index];
  if (!flow) {
    throw new Error(`There is no flow ${index}`);
  }
  const [
    { runSpecFlow },
    { mountApp, showFront },
    { shownText },
    { isVisible },
    { isInBackendCall },
  ] = await Promise.all([
    import("./testApi"),
    import("./app"),
    import("./accessibility"),
    import("./visibility"),
    import("../flowBackend"),
  ]);
  await company.begin(flow.file.startsWith("journeys/"));
  const world: FlowWorld = {
    front: null,
    keepScreen: keepScreen ?? undefined,
    mount: mountApp,
    signIn: (role) => Promise.resolve(company.connect(role)),
  };
  answerWith({ isVisible, shownText });
  showTabs(() => world.front);
  showFront(() => world.front);
  tellBackendApart(isInBackendCall);
  ownTimers(() => (isInBackendCall() ? "backend" : world.front));
  const stopClock = realEvery(3, () => world.front?.passIdleTime());
  try {
    return await runSpecFlow(flow, world);
  } finally {
    stopClock();
    forgetMadeFiles();
  }
}

process.on("message", async (message: Asked) => {
  if (message.type === "stop") {
    process.exit(0);
  }
  const began = realNow();
  try {
    if (message.type === "start") {
      started = await start(message.files, message.styles);
      if (message.layout) {
        const { keepScreens } = await import("./screens");
        keepScreen = keepScreens((screen) => say({ screen, type: "screen" }));
      }
      say({ flows: started.flows.map(({ name }) => name), ms: realNow() - began, type: "ready" });
      return;
    }
    const { attached, steps } = await run(message.index);
    say({ attached, index: message.index, ms: realNow() - began, ok: true, steps, type: "done" });
  } catch (caught) {
    const error = wordsOf(fromAny<Anything, unknown>(caught));
    say(
      started
        ? { error, index: message.index, ms: realNow() - began, ok: false, steps: 0, type: "done" }
        : { error, type: "broken" }
    );
  }
});
say({ type: "up" });
