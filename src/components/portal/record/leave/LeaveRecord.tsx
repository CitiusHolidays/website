"use client";

import { api } from "@convex/_generated/api";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { LeaveListRow } from "../../workspace/admin/leaveViewModel";
import { StatusBadge } from "../../workspace/portalWorkspaceListUi";
import { useRowDecisions } from "../../workspace/useRowDecisions";
import { editedLine } from "../editedLine";
import {
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordMissing,
  RecordTitle,
} from "../RecordDocument";
import { RecordSection } from "../RecordSection";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { listedRow, useSteadyRow } from "../useRecordRow";
import { leaveActions, leaveChips, leaveFacts } from "./leaveRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.leave;

/** A leave request from the list, or read by itself when the list has not loaded it. */
export function LeaveRecord({ id, workspace }: RecordDocumentProps) {
  const readable = Boolean(workspace.canFetch) && workspace.has(P.VIEW_LEAVE);
  const listed: LeaveListRow | undefined = listedRow(workspace.leaves, id);
  const read = useTrackedQuery(
    api.crm.leave.getListRow,
    readable && !listed ? { leaveId: id } : "skip"
  );
  const leave = useSteadyRow<LeaveListRow>(listed ?? read);
  if (leave === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={AREA} noun={NOUN} />;
  }
  return leave ? (
    <LeaveDocument leave={leave} workspace={workspace} />
  ) : (
    <RecordLoading area={AREA} noun={NOUN} />
  );
}

function LeaveDocument({ leave, workspace }: { leave: LeaveListRow; workspace: RecordWorkspace }) {
  const { main, menu } = leaveActions(leave, workspace, useRowDecisions());
  const name = leave.staffName || "Leave request";
  return (
    <>
      <RecordHeader
        actions={menu}
        area={AREA}
        code={name}
        edited={editedLine(leave.updatedAt)}
        main={main}
        noun={NOUN}
        state={<StatusBadge domain="leave" status={leave.status} />}
      />
      <RecordBody>
        <RecordTitle chips={leaveChips(leave)} title={name} />
        <div className="mt-6">
          <RecordSection facts={leaveFacts(leave)} title="Request" />
        </div>
      </RecordBody>
    </>
  );
}
