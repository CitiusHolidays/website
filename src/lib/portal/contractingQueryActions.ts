import { finalOrderOutcome } from "@convex/crm/contractingPipelinePolicy";
import { PORTAL_PERMISSIONS as P } from "./constants.js";
import { buildQueryStatusInitial } from "./queryStatusAction.js";

export function buildContractingSurfaceStatusAction(
  row: Parameters<typeof buildQueryStatusInitial>[0],
  has: (permission: string) => boolean
) {
  // The server refuses Contracting Progress on an order that is confirmed or lost.
  if (!has(P.MANAGE_CONTRACTING) || finalOrderOutcome(row)) {
    return null;
  }
  return {
    initial: buildQueryStatusInitial(row),
    label: "Status",
    modal: "queryStatus" as const,
  };
}
