import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { ConvexError } from "convex/values";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { isRuntimeString } from "@/lib/runtimeValues";

/** Stopping is always asked first: the trip leaves people's phones at once. */
export const STOP_PILOT = {
  cancelLabel: "Keep it running",
  confirmLabel: "Stop pilot",
  message:
    "The trip disappears from tour managers' phones at once. They can no longer see it, sync headcounts or announcements, open passports or record expenses for it in the app. The Staff Workspace keeps working as before.",
  title: "Stop the pilot for this trip?",
} as const;

export const WHO_CAN_CHANGE_PILOT =
  "The Operations Head, directors, admins and this Job Card's Operations owner can change it.";

export function pilotErrorText(cause: unknown) {
  if (!(cause instanceof ConvexError && isRuntimeString(cause.data))) {
    return "The pilot could not be changed. Try again.";
  }
  return cause.data === "FORBIDDEN"
    ? "Only the Operations Head, directors, admins and this Job Card's Operations owner can change the pilot."
    : cause.data;
}

/** Whether this trip shows in the apps of tour managers and travellers, and who may change that. */
export function useAppPilot(jobCardId: string) {
  const setAppPilot = useMutation(api.crm.jobCards.setAppPilot);
  return {
    change: (enabled: boolean) => setAppPilot({ enabled, jobCardId }),
    pilot: useTrackedQuery(api.crm.jobCards.getAppPilot, { jobCardId }),
  };
}
