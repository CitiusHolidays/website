"use client";

import { useEffect, useEffectEvent } from "react";
import { DocumentPreviewHost } from "@/components/portal/document-preview/DocumentPreviewHost";
import { usePortalWorkspaceState } from "@/components/portal/usePortalWorkspaceState";
import { PortalWorkspaceSpreadsheetModals } from "@/components/portal/workspace/modals/PortalWorkspaceSpreadsheetModals";
import type { PortalWorkspaceForm } from "@/components/portal/workspace/workspaceStateTypes";
import type { PortalDialogId } from "@/lib/portal/portalDialogs";
import type { JobCardRecord } from "./jobCardPageModel";

export interface JobCardFormRequest {
  initial: PortalWorkspaceForm;
  type: PortalDialogId;
}

const NO_FILTERS = new URLSearchParams();

/**
 * The Job Cards list's own forms and commands, for the page of one Job Card. It mounts when the
 * first form is asked for, so reading a Job Card does not load the list behind them.
 */
export default function JobCardForms({
  job,
  request,
}: {
  job: JobCardRecord;
  request: JobCardFormRequest;
}) {
  const { modal, record } = usePortalWorkspaceState("job-cards", NO_FILTERS);
  const open = useEffectEvent(({ initial, type }: JobCardFormRequest) =>
    record.openModal(type, initial)
  );
  useEffect(() => open(request), [request]);
  return (
    <>
      <PortalWorkspaceSpreadsheetModals workspace={{ ...modal, jobCards: [job] }} />
      <DocumentPreviewHost />
    </>
  );
}
