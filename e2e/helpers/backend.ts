import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Value } from "convex/values";
import type { E2eRoleProfileKey } from "../fixtures/staffProfiles";
import { e2eConvexDeployment, e2eConvexRunArguments } from "./convexAssert";
import { profileWith } from "./staffRoles";

export interface WaitingPassport {
  givenNames: string;
  jobCardId: string;
  surname: string;
}

/**
 * What a spec asks the backend itself, past the screens. Through the Convex command here, and straight
 * from the database in memory when a flow runs the spec (src/flows/browser/stand-ins/backend.ts).
 */
const run = promisify(execFile);

/** Runs a query written as text on the test's own backend, and returns its answer. */
export async function askBackend(query: string): Promise<Value> {
  const { stdout } = await run("bunx", e2eConvexRunArguments(query), { encoding: "utf8" });
  return JSON.parse(stdout.trim());
}

export async function travellerExists(fullName: string) {
  const name = JSON.stringify(fullName);
  const found = await askBackend(
    `const rows = await ctx.db.query("travellers").withSearchIndex("search_list", (q) => q.search("listSearchText", ${name})).take(20); return rows.some((row) => row.fullName === ${name});`
  );
  if (found !== true && found !== false) {
    throw new Error("The backend's answer about the traveller is neither yes nor no");
  }
  return found;
}

/** Runs a fixture of convex/crm/e2eSeed.ts, on the test's own local backend alone. */
async function runSeed(name: string, args: Value) {
  if (e2eConvexDeployment() !== "local" || process.env.E2E_PROVISIONING_TARGET !== "development") {
    throw new Error("This fixture is local-only");
  }
  const prefix = e2eConvexRunArguments("return null;").slice(0, -2);
  await run("bunx", [...prefix, `crm/e2eSeed:${name}`, JSON.stringify(args)]);
}

/** Gives a staff profile these roles on top of its own. None takes them away again. */
export async function setExtraRoles(role: E2eRoleProfileKey, extraRoles: readonly string[]) {
  await runSeed("upsertStaffProfile", profileWith(role, extraRoles));
}

/** Puts one made-up passport on a trip that waits for a person. Google Drive is not needed for it. */
export async function addWaitingPassport(passport: WaitingPassport) {
  await runSeed("addWaitingPassport", { ...passport });
}
