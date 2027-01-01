import { api } from "@convex/_generated/api";
import { useConvex } from "convex/react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import type { RecordAction } from "@/components/portal/record/RecordDocument";
import { useDueSoonMutation } from "@/components/portal/useDueSoonMutation";
import {
  JOB_CARD_ASSIGN,
  JOB_CARD_OWNER_KINDS,
  jobCardActionVisibility,
  jobCardCloseQuestion,
  jobCardDeleteMessage,
  jobCardHolderActions,
  jobCardOwnerToAssign,
  nextJobCardStatus,
} from "@/lib/portal/jobCardActions";
import { runMutation } from "@/lib/portal/runMutation";
import {
  buildTravelBatchModalInitial,
  deleteQuestionTitle,
  TRAVEL_BATCH_MODAL,
} from "@/lib/portal/workspaceContract";
import type { JobCardFormRequest } from "./JobCardForms";
import { type JobCardAccess, type JobCardRecord, readsAsTourManager } from "./jobCardPageModel";

interface JobCardActionsInput {
  access: JobCardAccess;
  /** Names of the records the Job Card's form links to. */
  formLinks: JobCardFormRequest["initial"];
  job: JobCardRecord;
  /** Runs the delete command while the page stops reading the record it removes. */
  onDelete: (command: () => Promise<void>) => Promise<void>;
  openForm: (type: JobCardFormRequest["type"], initial: JobCardFormRequest["initial"]) => void;
}

/** The actions of a Job Card's row, for the head of its page: one main button, the rest in More. */
export function useJobCardActions({
  access,
  formLinks,
  job,
  onDelete,
  openForm,
}: JobCardActionsInput) {
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const convex = useConvex();
  const updateStatus = useDueSoonMutation(api.crm.jobCards.updateStatus);
  const removeJobCard = useDueSoonMutation(api.crm.jobCards.remove);
  const visibility = jobCardActionVisibility(access);
  const { canManage, canManageTravelBatches } = visibility;
  const { id: jobCardId, jobCode } = job;

  const assignNow = jobCardOwnerToAssign(job, visibility);
  const assignAction = (kind: (typeof JOB_CARD_OWNER_KINDS)[number]): RecordAction => ({
    id: `assign-${kind}`,
    label: `Assign ${JOB_CARD_ASSIGN[kind].team}`,
    onSelect: () => openForm(JOB_CARD_ASSIGN[kind].modal, { jobCardId }),
  });
  const may = jobCardHolderActions(job, visibility);
  const status = may.moveOn ? nextJobCardStatus(job.status) : null;
  const move = (to: NonNullable<typeof status>) =>
    runMutation({ showToast: toast, successMessage: `${jobCode} moved to ${to}.` }, async () => {
      await updateStatus({ jobCardId, status: to });
    });
  /** The question shows the wait and any refusal itself, so the button behind it stays as it is. */
  const askToClose = () => {
    confirm({ ...jobCardCloseQuestion(jobCode), onConfirm: () => move("Closed") });
  };
  const moveOn: RecordAction | null = status && {
    id: "move-on",
    label: `Move to ${status}`,
    onSelect: status === "Closed" ? askToClose : () => move(status).catch(() => undefined),
    pendingLabel: "Moving…",
  };
  const edit: RecordAction | null = may.edit
    ? {
        id: "edit",
        label: "Edit",
        onSelect: () =>
          openForm("jobCard", { ...formLinks, entityId: jobCardId, focusedDetailType: "jobCard" }),
      }
    : null;
  const main = assignNow ? assignAction(assignNow) : moveOn;

  const copyCode = () =>
    navigator.clipboard.writeText(jobCode).then(
      () => {
        toast.success(`${jobCode} copied.`);
      },
      () => {
        toast.error("Unable to copy the Job Card code.");
      }
    );
  const remove = async () => {
    const hasFolder = await convex
      .query(api.crm.jobCards.hasTripFolder, { jobCardId })
      .catch(() => false);
    await confirm({
      confirmLabel: "Delete",
      danger: true,
      message: jobCardDeleteMessage(jobCode, hasFolder),
      onConfirm: () =>
        onDelete(async () => {
          await runMutation(
            { label: jobCode, showToast: toast, successMessage: `${jobCode} deleted` },
            () => removeJobCard({ jobCardId })
          );
        }),
      title: deleteQuestionTitle({ jobCardId }),
    });
  };

  const menu: (RecordAction | false | null)[] = [
    // Commercial Files is office work. A tour manager reads the trip's documents on the page itself.
    !readsAsTourManager(access) && {
      id: "files",
      label: "Files",
      onSelect: () => openForm("commercialFiles", { entityId: jobCardId, entryPoint: "jobCard" }),
    },
    { id: "copy", label: "Copy job card code", onSelect: copyCode },
    edit,
    ...JOB_CARD_OWNER_KINDS.map(
      (kind) =>
        visibility[JOB_CARD_ASSIGN[kind].allowed] && kind !== assignNow && assignAction(kind)
    ),
    canManage && {
      id: "share",
      label: "Share",
      onSelect: () => openForm("addJobCardCollaborator", { jobCardId }),
    },
    canManage &&
      job.collaboratorStaffIds.length > 0 && {
        id: "unshare",
        label: "Unshare",
        onSelect: () => openForm("removeJobCardCollaborator", { jobCardId }),
      },
    canManageTravelBatches && {
      id: "travel-batch",
      label: "Add Travel Batch",
      onSelect: () => openForm(TRAVEL_BATCH_MODAL, buildTravelBatchModalInitial({ job })),
    },
    main !== moveOn && moveOn,
    canManage && { danger: true, id: "delete", label: "Delete", onSelect: remove },
  ];
  return { edit, main, menu: menu.filter((action) => action !== false && action !== null) };
}
