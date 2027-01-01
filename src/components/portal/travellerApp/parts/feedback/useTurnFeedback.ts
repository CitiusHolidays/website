"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import { mapMutationError } from "@/lib/portal/runMutation";
import { OFFLINE_MESSAGE, useOffline } from "../../useOffline";
import { isOpen, type Opening } from "./feedbackWords";

/** Closing is asked, because someone may be writing. Opening again takes nothing from anyone. */
export function useTurnFeedback(jobCardId: string) {
  const setOpen = useMutation(api.crm.travelerFeedback.setAppFeedbackOpen);
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const offline = useOffline();
  const [problem, setProblem] = useState<string | null>(null);

  const turn = async (open: boolean) => {
    if (offline) {
      throw new Error(OFFLINE_MESSAGE);
    }
    try {
      await setOpen({ jobCardId, open });
    } catch (cause) {
      throw new Error(mapMutationError(cause, "Nothing was changed. Try again."), { cause });
    }
  };
  const reopen = async (opening: Opening) => {
    const done = isOpen({ ...opening, closedAt: null })
      ? "Feedback is open again."
      : "Feedback is no longer kept closed.";
    setProblem(null);
    try {
      await turn(true);
      toast.success(done);
    } catch (cause) {
      setProblem(mapMutationError(cause, "Nothing was changed. Try again."));
    }
  };
  const close = async (opening: Opening) => {
    setProblem(null);
    const open = isOpen(opening);
    await confirm({
      cancelLabel: open ? "Leave it open" : "Let it open",
      confirmLabel: open ? "Close feedback" : "Keep it closed",
      message: open
        ? "Travellers can no longer send feedback or add photos in the app, also someone who is writing now. What was sent stays, and feedback links still work. You can open it again."
        : "It will not open automatically: travellers cannot send feedback in the app until you let it open. Feedback links still work.",
      onConfirm: async () => {
        await turn(false);
        toast.success(open ? "Feedback is closed." : "Feedback stays closed.");
      },
      title: open ? "Close feedback in the app?" : "Keep feedback closed?",
    });
  };
  return { close, problem, reopen };
}
