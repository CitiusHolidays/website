"use client";

import { useState } from "react";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDateTime } from "@/lib/formatDate";
import { JobCardSection } from "./JobCardSection";
import { pilotErrorText, STOP_PILOT, useAppPilot, WHO_CAN_CHANGE_PILOT } from "./useAppPilot";

interface PilotState {
  canManage: boolean;
  changedAt: number | null;
  changedByName: string | null;
  enabled: boolean;
}

function pilotSummary(pilot: PilotState) {
  const when = pilot.changedAt ? formatDisplayDateTime(pilot.changedAt) : "";
  const by = pilot.changedByName ? ` by ${pilot.changedByName}` : "";
  if (pilot.enabled) {
    return `Started${by}${when ? ` on ${when}` : ""}. Assigned tour managers see this trip in the app and can use every app feature for it.`;
  }
  if (pilot.changedAt) {
    return `Stopped${by}${when ? ` on ${when}` : ""}. Tour managers do not see this trip in the app.`;
  }
  return "Not started. Tour managers do not see this trip in the app until the pilot starts.";
}

/**
 * The per-trip tour manager app pilot (owner decision, 7 Nov 2026). Nothing about the trip shows
 * in Citius Connect until someone starts the pilot; stopping it asks first, because the trip
 * leaves tour managers' phones at once. The Staff Workspace is not affected either way.
 */
export function JobCardAppPilot({ jobCardId }: { jobCardId: string }) {
  const { change, pilot } = useAppPilot(jobCardId);
  const [busy, setBusy] = useState(false);
  const [confirmingStop, setConfirmingStop] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  if (!pilot) {
    return null;
  }
  const apply = async (enabled: boolean) => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await change(enabled);
      setStatus(enabled ? "Pilot started." : "Pilot stopped.");
    } catch (cause) {
      setError(pilotErrorText(cause));
    }
    setConfirmingStop(false);
    setBusy(false);
  };
  const start = () => apply(true);
  const stop = () => apply(false);
  const askToStop = () => setConfirmingStop(true);
  const keepRunning = () => setConfirmingStop(false);
  return (
    <JobCardSection
      action={
        pilot.canManage && !confirmingStop ? (
          <Button
            className="portal-small-btn shrink-0"
            disabled={busy}
            loading={busy}
            onClick={pilot.enabled ? askToStop : start}
            type="button"
            variant="outline"
          >
            {pilot.enabled ? "Stop pilot" : "Start pilot"}
          </Button>
        ) : null
      }
      id="app-pilot"
      title="Tour manager app pilot"
    >
      <p className="max-w-prose text-brand-muted text-sm">
        <span
          className={`mr-2 inline-flex rounded-full px-2 py-0.5 font-medium text-xs ${pilot.enabled ? "bg-portal-success-soft text-portal-success" : "bg-brand-light text-brand-dark"}`}
        >
          {pilot.enabled ? "On" : "Off"}
        </span>
        {pilotSummary(pilot)}
      </p>
      {confirmingStop ? (
        <div className="mt-4 border-brand-border border-l-2 pl-4">
          <p className="font-semibold text-brand-dark text-sm">{STOP_PILOT.title}</p>
          <p className="mt-1 text-brand-muted text-sm">{STOP_PILOT.message}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button disabled={busy} loading={busy} onClick={stop} type="button" variant="danger">
              {STOP_PILOT.confirmLabel}
            </Button>
            <Button disabled={busy} onClick={keepRunning} type="button" variant="outline">
              {STOP_PILOT.cancelLabel}
            </Button>
          </div>
        </div>
      ) : null}
      {pilot.canManage ? null : (
        <p className="mt-2 text-[length:var(--portal-meta-size)] text-brand-muted">
          {WHO_CAN_CHANGE_PILOT}
        </p>
      )}
      <p aria-live="polite" className="mt-2 text-brand-muted text-sm empty:hidden" role="status">
        {status}
      </p>
      {error ? (
        <p className="mt-2 text-portal-danger text-sm" role="alert">
          {error}
        </p>
      ) : null}
    </JobCardSection>
  );
}
