import { api } from "@convex/_generated/api";
import type { MutationCtx } from "@convex/_generated/server";
import type { StaffRole } from "@convex/crm/lib";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { flushFlowTimers } from "./browserGaps";
import { answerDatabaseCallsTogether, connectFlowBackend, FlowConnections } from "./flowBackend";
import { openBloodBrowserPage } from "./flowBloodBrowser";
import { type FlowPage, openPage } from "./flowPage";
import { getFlowRuntime, recordFlowMetrics } from "./flowRuntime";

const accountOf = (name: string) => `https://auth.citius.test|${name}`;

let openMemoryOffices = 0;

/** An empty Citius office on a made-up database: hire people, file records, then work as someone. */
export function openOffice() {
  const backend = convexTest({ modules, schema });
  rateLimiterTest.register(backend);
  const answerAtOnce = answerDatabaseCallsTogether();
  const countsAsMemoryOffice = getFlowRuntime().mode === "memory";
  if (countsAsMemoryOffice) {
    openMemoryOffices += 1;
  }
  const pages: FlowPage[] = [];
  const connections = new FlowConnections();
  let officeClosed = false;

  const signIn = async (name: string) => {
    const person = backend.withIdentity({ subject: name, tokenIdentifier: accountOf(name) });
    return { access: await person.query(api.crm.staff.getMyPortalAccess, {}), person };
  };

  return {
    /** Closes every page in try/finally, releases runtime hooks, and returns total steps taken. */
    close: () => {
      if (officeClosed) {
        return 0;
      }
      officeClosed = true;
      let firstError: Error | null = null;
      let steps = 0;
      let frames = 0;
      try {
        for (const page of pages) {
          steps += page.steps();
          frames += page.frames().length;
          try {
            page.close();
          } catch (caught) {
            firstError ??= caught instanceof Error ? caught : new Error(String(caught));
          }
        }
      } finally {
        answerAtOnce();
        if (countsAsMemoryOffice) {
          openMemoryOffices -= 1;
          if (openMemoryOffices === 0) {
            flushFlowTimers();
          }
        }
        recordFlowMetrics({ frames, steps });
      }
      if (firstError) {
        throw firstError;
      }
      return steps;
    },
    file: <Result>(records: (ctx: MutationCtx) => Promise<Result>) => backend.run(records),
    hire: (name: string, roles: StaffRole[]) =>
      backend.run((ctx) =>
        ctx.db.insert("staffUsers", {
          active: true,
          authUserId: accountOf(name),
          createdAt: 1,
          email: `${name}@citius.test`,
          emailNormalized: `${name}@citius.test`,
          name,
          roles,
          updatedAt: 1,
        })
      ),
    /** A live connection of one person's own: what the others on such a connection save, it hears. */
    signInLive: async (name: string) => {
      const { access, person } = await signIn(name);
      return { access, backend: connectFlowBackend(person, { connections }) };
    },
    workAs: async (name: string, view: string, address: string): Promise<FlowPage> => {
      const { access, person } = await signIn(name);
      const options = { access, address, backend: connectFlowBackend(person), view };
      const page =
        getFlowRuntime().mode === "blood"
          ? await openBloodBrowserPage(options)
          : await openPage(options);
      pages.push(page);
      return page;
    },
  };
}
