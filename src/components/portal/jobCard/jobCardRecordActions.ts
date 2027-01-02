import type { RecordAction } from "@/components/portal/record/RecordDocument";
import {
  JOB_CARD_ASSIGN,
  JOB_CARD_OWNER_KINDS,
  jobCardActionVisibility,
  jobCardHolderActions,
  jobCardOwnerToAssign,
  nextJobCardStatus,
} from "@/lib/portal/jobCardActions";
import { ownersSeen } from "@/lib/portal/ownersSeen";
import { buildTravelBatchModalInitial, TRAVEL_BATCH_MODAL } from "@/lib/portal/workspaceContract";
import type { JobCardFormRequest } from "./JobCardForms";
import { type JobCardAccess, type JobCardRecord, readsAsTourManager } from "./jobCardPageModel";

type NextStatus = NonNullable<ReturnType<typeof nextJobCardStatus>>;

export interface JobCardActionsInput {
  access: JobCardAccess;
  /** Names of the records the Job Card's form links to. */
  formLinks: JobCardFormRequest["initial"];
  job: JobCardRecord;
  openForm: (type: JobCardFormRequest["type"], initial: JobCardFormRequest["initial"]) => void;
}

export interface JobCardCommands {
  askToClose: () => void;
  copyCode: () => Promise<void>;
  move: (to: NextStatus) => Promise<void>;
  remove: () => Promise<void>;
}

/** The actions of a Job Card's row, for the head of its page: one main button, the rest in More. */
export function jobCardRecordActions(
  { access, formLinks, job, openForm }: JobCardActionsInput,
  { askToClose, copyCode, move, remove }: JobCardCommands
) {
  const visibility = jobCardActionVisibility(access);
  const { canManage } = visibility;
  const may = jobCardHolderActions(job, visibility);
  const { id: jobCardId } = job;

  const assignNow = jobCardOwnerToAssign(job, visibility);
  const assignAction = (kind: (typeof JOB_CARD_OWNER_KINDS)[number]): RecordAction => ({
    id: `assign-${kind}`,
    label: `Assign ${JOB_CARD_ASSIGN[kind].team}`,
    onSelect: () => {
      const { modal } = JOB_CARD_ASSIGN[kind];
      openForm(modal, { ...ownersSeen(modal, [{ ...job, id: jobCardId }]), jobCardId });
    },
  });
  const status = may.moveOn ? nextJobCardStatus(job.status) : null;
  const moveOn: RecordAction | null = status && {
    id: "move-on",
    label: `Move to ${status}`,
    onSelect:
      status === "Closed"
        ? askToClose
        : () =>
            move(status).catch(() => {
              // `move` has already shown the refusal.
            }),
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
    may.share && {
      id: "share",
      label: "Share",
      onSelect: () => openForm("addJobCardCollaborator", { jobCardId }),
    },
    may.unshare &&
      job.collaboratorStaffIds.length > 0 && {
        id: "unshare",
        label: "Unshare",
        onSelect: () => openForm("removeJobCardCollaborator", { jobCardId }),
      },
    may.addTravelBatch && {
      id: "travel-batch",
      label: "Add Travel Batch",
      onSelect: () => openForm(TRAVEL_BATCH_MODAL, buildTravelBatchModalInitial({ job })),
    },
    main !== moveOn && moveOn,
    canManage && { danger: true, id: "delete", label: "Delete", onSelect: remove },
  ];
  return { edit, main, menu: menu.filter((action) => action !== false && action !== null) };
}
