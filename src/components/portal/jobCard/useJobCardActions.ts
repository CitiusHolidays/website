import { api } from "@convex/_generated/api";
import { useConvex } from "convex/react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useDueSoonMutation } from "@/components/portal/useDueSoonMutation";
import { jobCardCloseQuestion, jobCardDeleteMessage } from "@/lib/portal/jobCardActions";
import { runMutation } from "@/lib/portal/runMutation";
import { deleteQuestionTitle } from "@/lib/portal/workspaceContract";
import {
  type JobCardActionsInput,
  type JobCardCommands,
  jobCardRecordActions,
} from "./jobCardRecordActions";

interface JobCardPageActionsInput extends JobCardActionsInput {
  /** Runs the delete command while the page stops reading the record it removes. */
  onDelete: (command: () => Promise<void>) => Promise<void>;
}

/** The commands of the Job Card's page. Which of them it offers is in jobCardRecordActions. */
export function useJobCardActions({ onDelete, ...input }: JobCardPageActionsInput) {
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const convex = useConvex();
  const updateStatus = useDueSoonMutation(api.crm.jobCards.updateStatus);
  const removeJobCard = useDueSoonMutation(api.crm.jobCards.remove);
  const { id: jobCardId, jobCode } = input.job;

  const move: JobCardCommands["move"] = (to) =>
    runMutation({ showToast: toast, successMessage: `${jobCode} moved to ${to}.` }, async () => {
      await updateStatus({ jobCardId, status: to });
    });
  /** The question shows the wait and any refusal itself, so the button behind it stays as it is. */
  const askToClose = () => {
    confirm({ ...jobCardCloseQuestion(jobCode), onConfirm: () => move("Closed") });
  };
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

  return jobCardRecordActions(input, { askToClose, copyCode, move, remove });
}
