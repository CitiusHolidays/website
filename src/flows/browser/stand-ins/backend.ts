import type { E2eRoleProfileKey } from "../../../../e2e/fixtures/staffProfiles";
import type { WaitingPassport } from "../../../../e2e/helpers/backend";
import { profileWith } from "../../../../e2e/helpers/staffRoles";
import { flowCompany } from "../company";

/** In place of `e2e/helpers/backend.ts` in a flow: the same questions, asked of the database in memory. */
export async function travellerExists(fullName: string) {
  const names = await flowCompany().read(async ({ db }) => {
    const travellers = await db.query("travellers").collect();
    return travellers.map((traveller) => traveller.fullName);
  });
  return names.includes(fullName);
}

export async function setExtraRoles(role: E2eRoleProfileKey, extraRoles: readonly string[]) {
  await flowCompany().runInternal("crm/e2eSeed:upsertStaffProfile", profileWith(role, extraRoles));
}

export async function addWaitingPassport(passport: WaitingPassport) {
  await flowCompany().runInternal("crm/e2eSeed:addWaitingPassport", { ...passport });
}

export function askBackend(): Promise<never> {
  throw new Error("A flow has no Convex command. Ask the database in memory instead");
}
