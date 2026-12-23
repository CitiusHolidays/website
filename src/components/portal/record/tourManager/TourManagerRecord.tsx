"use client";

import { api } from "@convex/_generated/api";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { canAssignTourManagers, isExternalTourManager } from "@/lib/portal/permissions";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { TOUR_MANAGER_COLUMNS } from "../../workspace/operations/tourManagerColumns";
import type { PortalTourManagerListRow } from "../../workspace/portalViewTypes";
import { StatusBadge } from "../../workspace/portalWorkspaceListUi";
import { columnFacts } from "../columnFacts";
import { JobCardFact } from "../JobCardFact";
import { FactsRecord, RecordGate } from "../ListRecord";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps } from "../recordTypes";
import { listedRow } from "../useRecordRow";
import {
  tourManagerActions,
  tourManagerContact,
  tourManagerInstructions,
} from "./tourManagerRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.tourManager;

/** A Tour Manager with the tour they lead now. */
export function TourManagerRecord({ id, workspace }: RecordDocumentProps) {
  // The list is closed to an external tour manager's login, whatever permission it holds.
  const readable =
    Boolean(workspace.canFetch) &&
    workspace.has(P.VIEW_TOUR_MANAGERS) &&
    !isExternalTourManager(workspace.access);
  const listed: PortalTourManagerListRow | undefined = listedRow(workspace.tourManagers, id);
  const read = useTrackedQuery(
    api.crm.ops.getTourManagerListRow,
    readable && !listed ? { tourManagerId: id } : "skip"
  );
  return (
    <RecordGate<PortalTourManagerListRow>
      area={AREA}
      noun={NOUN}
      readable={readable}
      row={listed ?? read}
      workspace={workspace}
    >
      {(manager) => {
        const canAssign = canAssignTourManagers(workspace.access ?? {});
        const { main, menu } = tourManagerActions(manager, canAssign, workspace);
        const facts = (...ids: string[]) =>
          columnFacts(TOUR_MANAGER_COLUMNS, manager, ids, {
            values: { job: <JobCardFact has={workspace.has} row={manager} /> },
            wide: ["current-tour"],
          });
        return (
          <FactsRecord
            actions={menu}
            area={AREA}
            chips={[{ id: "job", label: manager.jobCode }]}
            code={manager.name}
            main={main}
            noun={NOUN}
            sections={[
              {
                facts: [
                  ...facts("current-tour", "job", "calling", "available", "status"),
                  ...tourManagerInstructions(manager, canAssign),
                ],
                title: "Tour",
              },
              { facts: tourManagerContact(manager, canAssign), title: "Contact" },
            ]}
            state={<StatusBadge domain="tourManager" status={manager.status} />}
            title={manager.name}
          />
        );
      }}
    </RecordGate>
  );
}
