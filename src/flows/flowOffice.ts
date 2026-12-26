import { api } from "@convex/_generated/api";
import type { MutationCtx } from "@convex/_generated/server";
import type { StaffRole } from "@convex/crm/lib";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { answerDatabaseCallsTogether, connectFlowBackend } from "./flowBackend";
import { openPage } from "./flowPage";

const accountOf = (name: string) => `https://auth.citius.test|${name}`;

/** An empty Citius office on a made-up database: hire people, file records, then work as someone. */
export function openOffice() {
  const backend = convexTest({ modules, schema });
  rateLimiterTest.register(backend);
  const answerAtOnce = answerDatabaseCallsTogether();
  const pages: Awaited<ReturnType<typeof openPage>>[] = [];

  return {
    /** Closes every page, and says how many steps were taken on them. */
    close: () => {
      for (const page of pages) {
        page.close();
      }
      answerAtOnce();
      return pages.reduce((steps, page) => steps + page.steps(), 0);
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
    workAs: async (name: string, view: string, address: string) => {
      const person = backend.withIdentity({ subject: name, tokenIdentifier: accountOf(name) });
      const access = await person.query(api.crm.staff.getMyPortalAccess, {});
      const page = await openPage({ access, address, backend: connectFlowBackend(person), view });
      pages.push(page);
      return page;
    },
  };
}
