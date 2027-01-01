"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { type FormEvent, useState } from "react";
import { useSeenVersion, versionSent } from "@/components/portal/operations/panels/useSeenVersion";
import { PortalForm } from "@/components/portal/PortalForm";
import { PanelHead } from "@/components/portal/PortalPanel";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import { ControlledDialogClose } from "@/components/ui/application-dialog";
import {
  DELETE_SESSION_COPY,
  deleteReasonProblem,
  formatSessionSpan,
  type SessionDeletion,
} from "@/lib/officeCheckIn/presentation";
import { propertiesWhen } from "@/lib/runtimeValues";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { DialogBody, DialogFooter, ReasonField, ServerError } from "./OfficeCheckInParts";
import type { CheckInRecord } from "./officeCheckInTypes";

const REASON_HELP = {
  erase: "Optional. It isn't saved, because nothing about the session is kept.",
  trail: "Required. Saved with the deletion record under your name.",
} satisfies Record<SessionDeletion, string>;

/**
 * Confirms deleting one session. Admin erases it with its history; Directors
 * leave a deletion record with their reason. The server decides which applies.
 */
export function DeleteSessionForm({
  deletion,
  onBack,
  onBusyChange,
  onDone,
  personName,
  session,
  subtitle,
  timeZone,
}: {
  deletion: SessionDeletion;
  onBack: (() => void) | null;
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
  personName: string | null;
  session: CheckInRecord;
  subtitle: string;
  timeZone: string;
}) {
  const toast = usePortalToast();
  const deleteCheckIn = useMutation(api.crm.officeCheckIns.deleteCheckIn);
  const [reason, setReason] = useState("");
  useReportUnsavedChanges(Boolean(reason.trim()));
  const [serverError, setServerError] = useState("");
  const [busy, setBusy] = useState(false);
  const span = formatSessionSpan(session, timeZone);
  const version = useSeenVersion(String(session.updatedAt));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    setBusy(true);
    onBusyChange(true);
    setServerError("");
    const trimmed = reason.trim();
    // Settle the request first so every path unlocks; no try/finally, which React Compiler
    // cannot compile.
    const failure = await deleteCheckIn({
      checkInId: session._id,
      ...propertiesWhen(trimmed !== "", () => ({ reason: trimmed })),
      ...versionSent(version),
    }).then(
      () => "",
      (error) => formatConvexError(error, "Couldn't delete the session. Try again.")
    );
    setBusy(false);
    onBusyChange(false);
    if (failure) {
      version.lookAgain();
      setServerError(failure);
      return;
    }
    // Close only after the busy lock is released, so the dialog is allowed to close.
    toast.success(personName ? `Session deleted for ${personName}.` : "Session deleted.");
    onDone();
  };

  return (
    <PortalForm
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={submit}
      problems={() => ({ reason: deleteReasonProblem(reason, deletion) })}
      saving={busy}
    >
      <PanelHead title="Delete session?" />
      <DialogBody>
        <p className="mb-4 text-brand-muted text-sm">{subtitle}</p>
        <p className="font-heading font-semibold text-brand-dark text-lg tabular-nums">{span}</p>
        <p className="mt-2 text-brand-dark text-sm">{DELETE_SESSION_COPY[deletion]}</p>
        <div className="mt-4">
          <ReasonField
            help={REASON_HELP[deletion]}
            onChange={setReason}
            placeholder="For example: test clock-in"
            value={reason}
          />
        </div>
        <div className="mt-3">
          <ServerError message={serverError} />
        </div>
      </DialogBody>
      <DialogFooter>
        {onBack ? (
          <button className="portal-outline-btn" disabled={busy} onClick={onBack} type="button">
            Back
          </button>
        ) : (
          <ControlledDialogClose className="portal-outline-btn" disabled={busy} type="button">
            Cancel
          </ControlledDialogClose>
        )}
        <button
          aria-busy={busy || undefined}
          className="portal-danger-btn"
          disabled={busy}
          type="submit"
        >
          <SteadyLabel label="Delete session" saving={busy} savingLabel="Deleting…" />
        </button>
      </DialogFooter>
    </PortalForm>
  );
}
