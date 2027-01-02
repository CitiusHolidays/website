"use client";

import { api } from "@convex/_generated/api";
import { useConvex } from "convex/react";
import {
  CircleCheck,
  ClipboardList,
  Copy,
  FolderOpen,
  Layers,
  MessagesSquare,
  NotebookText,
  Pencil,
  Share2,
  Ticket,
  UserMinus,
  UserRoundCog,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { cloneElement, isValidElement } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import {
  type ActionElement,
  type OptionalAction,
  QueryRowActions,
} from "@/components/portal/QueryRowActions";
import {
  JOB_CARD_ASSIGN,
  JOB_CARD_OWNER_KINDS,
  type JobCardActionVisibility,
  jobCardCloseQuestion,
  jobCardDeleteMessage,
  jobCardHolderActions,
  jobCardOwnerToAssign,
  nextJobCardStatus,
} from "@/lib/portal/jobCardActions";
import type { JobCardOwnerKind } from "@/lib/portal/jobCardListPresentation";
import { ownersSeen } from "@/lib/portal/ownersSeen";
import { runMutation } from "@/lib/portal/runMutation";
import { buildTravelBatchModalInitial, TRAVEL_BATCH_MODAL } from "@/lib/portal/workspaceContract";
import type {
  JobCardsViewProps,
  PortalDeleteHandler,
  PortalJobCardListRow,
  PortalModalOpener,
} from "../portalViewTypes";
import { DeleteButton } from "../portalWorkspaceListUi";
import type { RowHold } from "../useRowDecisions";

type Icon = typeof Copy;

export interface JobCardRowActionsInput {
  deleteItem: PortalDeleteHandler;
  hold: RowHold;
  isMoving: (row: PortalJobCardListRow) => boolean;
  openModal: PortalModalOpener;
  removeJobCard: JobCardsViewProps["removeJobCard"];
  updateJobStatus: JobCardsViewProps["updateJobStatus"];
  visibility: JobCardActionVisibility;
}

const ASSIGN_ICON = {
  Contracting: UserRoundCog,
  Operations: UsersRound,
  Ticketing: Ticket,
} as const satisfies Record<JobCardOwnerKind, Icon>;

const FEEDBACK = [
  { Icon: ClipboardList, label: "Internal tour report", view: "report" },
  { Icon: NotebookText, label: "Earlier team notes", view: "managers" },
  { Icon: MessagesSquare, label: "Traveller feedback", view: "travellers" },
] as const;

function menuButton(ItemIcon: Icon, label: string, onSelect: () => void, disabled = false) {
  return (
    <button
      className="portal-small-btn"
      disabled={disabled}
      key={label}
      onClick={onSelect}
      type="button"
    >
      <ItemIcon aria-hidden="true" size={14} />
      <span>{label}</span>
    </button>
  );
}

/** Joins the groups of the menu. Each one starts apart from the last, whatever of it is allowed. */
function joinGroups(groups: OptionalAction[][]): ActionElement[] {
  return groups.flatMap((group, index) => {
    const [first, ...others] = group.filter((action) => isValidElement(action));
    return first ? [cloneElement(first, { "data-apart": index > 0 }), ...others] : [];
  });
}

function feedbackLinks(jobCardId: string) {
  return FEEDBACK.map(({ Icon: ItemIcon, label, view }) => (
    <Link
      className="portal-small-btn"
      href={`/portal/post-tour-feedback?jobCardId=${encodeURIComponent(jobCardId)}&view=${view}`}
      key={view}
      prefetch={false}
    >
      <ItemIcon aria-hidden="true" size={14} />
      <span>{label}</span>
    </Link>
  ));
}

export function JobCardRowActions({
  deleteItem,
  hold,
  isMoving,
  job,
  openModal,
  removeJobCard,
  updateJobStatus,
  visibility,
}: JobCardRowActionsInput & { job: PortalJobCardListRow }) {
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const convex = useConvex();
  const jobCardId = String(job.id);
  const { canManage } = visibility;
  const may = jobCardHolderActions(job, visibility);
  const assignNow = jobCardOwnerToAssign(job, visibility);

  const assign = (kind: JobCardOwnerKind) => {
    const { modal } = JOB_CARD_ASSIGN[kind];
    openModal(modal, { ...ownersSeen(modal, [{ ...job, id: jobCardId }]), jobCardId });
  };
  const copyCode = () =>
    navigator.clipboard.writeText(job.jobCode).then(
      () => toast.success(`${job.jobCode} copied.`),
      () => toast.error("Unable to copy the Job Card code.")
    );
  const nextStatus = nextJobCardStatus(job.status);
  const move = (to: NonNullable<typeof nextStatus>, action = "move") =>
    hold({
      action,
      rowId: job.id,
      save: () =>
        runMutation({ showToast: toast, successMessage: `${job.jobCode} moved to ${to}.` }, () =>
          updateJobStatus({ jobCardId, status: to })
        ),
    });
  /** The question shows the wait and any refusal itself, so the row behind it only dims. */
  const askToClose = () => {
    confirm({ ...jobCardCloseQuestion(job.jobCode), onConfirm: () => move("Closed", "close") });
  };
  const moveOn = (to: NonNullable<typeof nextStatus>) =>
    to === "Closed" ? askToClose() : move(to).catch(() => undefined);
  const remove = async () => {
    const hasFolder = await convex
      .query(api.crm.jobCards.hasTripFolder, { jobCardId })
      .catch(() => false);
    await deleteItem(
      job.jobCode,
      removeJobCard,
      { jobCardId },
      {
        confirmMessage: jobCardDeleteMessage(job.jobCode, hasFolder),
      }
    );
  };

  const overflowActions = joinGroups([
    [
      menuButton(FolderOpen, "Files", () =>
        openModal("commercialFiles", { entityId: jobCardId, entryPoint: "jobCard" })
      ),
      menuButton(Copy, "Copy job card code", copyCode),
      may.edit &&
        menuButton(Pencil, "Edit", () =>
          openModal("jobCard", { entityId: jobCardId, focusedDetailType: "jobCard" })
        ),
    ],
    [
      ...JOB_CARD_OWNER_KINDS.map(
        (kind) =>
          visibility[JOB_CARD_ASSIGN[kind].allowed] &&
          kind !== assignNow &&
          menuButton(ASSIGN_ICON[kind], `Assign ${JOB_CARD_ASSIGN[kind].team}`, () => assign(kind))
      ),
      may.share &&
        menuButton(Share2, "Share", () => openModal("addJobCardCollaborator", { jobCardId })),
      may.unshare &&
        job.hasCollaborators &&
        menuButton(UserMinus, "Unshare", () =>
          openModal("removeJobCardCollaborator", { jobCardId })
        ),
    ],
    [
      may.addTravelBatch &&
        menuButton(Layers, "Add Travel Batch", () =>
          openModal(
            TRAVEL_BATCH_MODAL,
            buildTravelBatchModalInitial({ job: { ...job, id: jobCardId } })
          )
        ),
      may.moveOn &&
        nextStatus &&
        menuButton(CircleCheck, `Move to ${nextStatus}`, () => moveOn(nextStatus), isMoving(job)),
    ],
    feedbackLinks(jobCardId),
    [
      canManage && (
        <DeleteButton
          className="portal-danger-btn"
          key="delete"
          label={job.jobCode}
          onClick={remove}
          type="button"
        />
      ),
    ],
  ]);

  return (
    <QueryRowActions
      label={job.jobCode}
      overflowActions={overflowActions}
      primaryAction={
        assignNow ? (
          <button
            className="portal-small-btn"
            onClick={() => assign(assignNow)}
            title={`Assign ${JOB_CARD_ASSIGN[assignNow].team}`}
            type="button"
          >
            <span>
              Assign<span className="md:sr-only"> {JOB_CARD_ASSIGN[assignNow].team}</span>
            </span>
          </button>
        ) : null
      }
    />
  );
}
