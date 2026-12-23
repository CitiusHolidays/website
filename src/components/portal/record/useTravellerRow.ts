import { api } from "@convex/_generated/api";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { PortalPassportTravellerRow } from "../workspace/portalViewTypes";
import type { RecordWorkspace } from "./recordTypes";
import { listedRow } from "./useRecordRow";

/** A traveller from the page's list, or read by itself when the list has not loaded it. */
export function useTravellerRow(id: string, workspace: RecordWorkspace) {
  const readable = workspace.has(P.VIEW_TRAVELLERS);
  const listed: PortalPassportTravellerRow | undefined = listedRow(workspace.travellers, id);
  const read = useTrackedQuery(
    api.crm.travellers.getListRow,
    workspace.canFetch && readable && !listed ? { travellerId: id } : "skip"
  );
  const row: PortalPassportTravellerRow | null | undefined = listed ?? read;
  return { readable, row };
}
