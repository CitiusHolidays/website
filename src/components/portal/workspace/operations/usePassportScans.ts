import { useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import { runMutation } from "@/lib/portal/runMutation";
import type { PassportDocumentsViewProps } from "../portalViewTypes";
import { formatConvexError, openPortalFile } from "../portalWorkspaceListHelpers";
import { passportScanUrl } from "./passportScan";

/** Opens and deletes a stored passport scan, from the list or from the open record. */
export function usePassportScans(removePassport: PassportDocumentsViewProps["removePassport"]) {
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const [viewingTravellerId, setViewingTravellerId] = useState<string | null>(null);

  const openScan = async (travellerId: string) => {
    setViewingTravellerId(travellerId);
    try {
      await openPortalFile(passportScanUrl(travellerId));
    } catch (err) {
      console.error(err);
      toast.error(formatConvexError(err, "Unable to open passport scan."));
    }
    setViewingTravellerId(null);
  };

  const deleteScan = async (travellerName: string, travellerId: string) => {
    await confirm({
      confirmLabel: "Delete",
      danger: true,
      message: `Delete passport scan for ${travellerName}? This cannot be undone.`,
      onConfirm: () =>
        runMutation({ showToast: toast, successMessage: "Passport scan deleted." }, () =>
          removePassport({ travellerId })
        ),
      title: "Delete passport scan",
    });
  };
  return { deleteScan, openScan, viewingTravellerId };
}
