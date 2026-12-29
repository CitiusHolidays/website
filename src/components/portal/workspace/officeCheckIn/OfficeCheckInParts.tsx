"use client";

import type { AwayReason, SignalOutcome } from "@convex/crm/officeCheckInVerification";
import { MapPin, Wifi } from "lucide-react";
import { type ChangeEvent, type ReactNode, useId, useRef } from "react";
import { useFieldMessage } from "@/components/portal/formChecksContext";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { FieldMessage } from "@/components/portal/PortalForm";
import {
  UnsavedChangesProvider,
  useUnsavedChangesGuard,
} from "@/components/portal/PortalUnsavedChanges";
import { ControlledDialog } from "@/components/ui/application-dialog";
import {
  checkBadgeFor,
  DAY_STATUS_LABELS,
  DAY_STATUS_TONES,
  type DayStatus,
  describeGeofenceReason,
  describeNetworkReason,
  OUTCOME_LABELS,
  type StatusTone,
} from "@/lib/officeCheckIn/presentation";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { Badge } from "../portalWorkspaceListUi";
import type { VerificationRecord } from "./officeCheckInTypes";

export const FIELD_LABEL = "font-medium text-brand-dark text-sm";
export const FIELD_HINT = "text-brand-muted text-[length:var(--portal-meta-size)]";

// Badges keep their words on one line; a two-line "Awaiting / review" pill reads as two labels.
export function ToneBadge({ label, tone }: { label: string; tone: StatusTone }) {
  return (
    <span className="inline-flex shrink-0 whitespace-nowrap">
      <Badge label={label} tone={tone} />
    </span>
  );
}

export function OutcomeBadge({
  awayReason,
  outcome,
}: {
  awayReason?: AwayReason;
  outcome: SignalOutcome;
}) {
  const badge = checkBadgeFor(outcome, awayReason);
  return <ToneBadge label={badge.label} tone={badge.tone} />;
}

export function DayStatusBadge({ status }: { status: DayStatus }) {
  return <ToneBadge label={DAY_STATUS_LABELS[status]} tone={DAY_STATUS_TONES[status]} />;
}

function SignalRow({
  icon,
  label,
  outcome,
  reason,
}: {
  icon: "location" | "network";
  label: string;
  /** Left out once the person has said where they are: then it's evidence, not a verdict. */
  outcome: SignalOutcome | null;
  reason: string;
}) {
  const Icon = icon === "network" ? Wifi : MapPin;
  return (
    <li className="flex items-start gap-2.5">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-muted" />
      <p className="min-w-0 text-pretty text-brand-dark text-sm">
        <span className="font-medium">{label}:</span>{" "}
        {outcome ? `${OUTCOME_LABELS[outcome].toLowerCase()}. ` : null}
        <span className="text-brand-muted">{reason}</span>
      </p>
    </li>
  );
}

/**
 * Each signal of one clock-in or clock-out, one plain sentence per line. With an away answer the
 * lines say what the device reported without calling it a pass or a fail.
 */
export function SignalList({
  awayReason,
  record,
}: {
  awayReason?: AwayReason;
  record: VerificationRecord;
}) {
  const verdict = (outcome: SignalOutcome) => (awayReason && outcome !== "pass" ? null : outcome);
  if (record.requirement === "not_configured") {
    return (
      <p className={FIELD_HINT}>
        No check-in rule was set for this office, so the result is uncertain.
      </p>
    );
  }
  return (
    <ul className="grid gap-2">
      {record.network ? (
        <SignalRow
          icon="network"
          label="Office internet"
          outcome={verdict(record.network.outcome)}
          reason={describeNetworkReason(record.network.reason, record.network.matchedLabel)}
        />
      ) : null}
      {record.geofence ? (
        <SignalRow
          icon="location"
          label="Location"
          outcome={verdict(record.geofence.outcome)}
          reason={describeGeofenceReason(record.geofence.reason, record.geofence.accuracyMeters)}
        />
      ) : null}
    </ul>
  );
}

const TEXTAREA_CLASS = "portal-input portal-field min-h-20! py-2.5!";

/** Required audit reason. The form names its problem "reason". */
export function ReasonField({
  help = "Saved in the history with your name.",
  onChange,
  placeholder = "For example: confirmed with the branch manager",
  value,
}: {
  help?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  value: string;
}) {
  const id = useId();
  const fieldId = `${id}-reason`;
  const error = useFieldMessage(fieldId);
  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) =>
    onChange(event.currentTarget.value);
  return (
    <div className="grid gap-1.5">
      <label className={FIELD_LABEL} htmlFor={`${id}-reason`}>
        Reason
      </label>
      <textarea
        aria-describedby={error ? `${id}-reason-help ${id}-reason-error` : `${id}-reason-help`}
        aria-invalid={error ? true : undefined}
        className={TEXTAREA_CLASS}
        data-field-key="reason"
        id={fieldId}
        maxLength={500}
        name="reason"
        onChange={handleChange}
        placeholder={placeholder}
        value={value}
      />
      <p className={FIELD_HINT} id={`${id}-reason-help`}>
        {help}
      </p>
      <FieldMessage fieldId={fieldId} id={`${id}-reason-error`} />
    </div>
  );
}

export function ServerError({ message }: { message: string }) {
  if (!message) {
    return null;
  }
  return (
    <p className="portal-form-alert" role="alert">
      {message}
    </p>
  );
}

/** One line that needs the reader's attention: a small mark and its reason. */
export function AttentionLine({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2.5 text-pretty text-brand-dark text-sm">
      <span
        aria-hidden="true"
        className="mt-1.5 size-2 shrink-0 rounded-full bg-portal-attention-mark"
      />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/**
 * The one dialog frame the view uses: the portal's entity-modal layer, a
 * scrolling body and a footer that stays in view on short screens.
 */
export function OfficeDialog({
  busy,
  children,
  onClose,
  open,
  size = "md",
}: {
  busy: boolean;
  children: ReactNode;
  onClose: () => void;
  open: boolean;
  size?: "lg" | "md";
}) {
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      onClose();
    }
  };
  const popupRef = useRef<HTMLDivElement>(null);
  const { allowClose, report } = useUnsavedChangesGuard({
    busy: () => busy,
    close: onClose,
    open,
    popupRef,
  });
  const width = size === "lg" ? "max-w-2xl" : "max-w-lg";
  return (
    <ControlledDialog
      allowClose={allowClose}
      backdropClassName="portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-[var(--portal-scrim)]"
      closeDisabled={busy}
      escapeDisabled={busy}
      onOpenChange={handleOpenChange}
      open={open}
      popupClassName={`portal-shell portal-dialog motion-reduce-spatial relative flex max-h-[calc(100dvh-2rem)] w-full ${width} flex-col overflow-hidden rounded-xl border border-brand-border bg-white shadow-portal`}
      popupRef={popupRef}
      viewportClassName={`fixed inset-0 ${PORTAL_Z.entityModal} grid place-items-center p-4`}
    >
      <PortalDialogContents open={open}>
        <UnsavedChangesProvider report={report}>{children}</UnsavedChangesProvider>
      </PortalDialogContents>
    </ControlledDialog>
  );
}

/** Scrolling content area of an `OfficeDialog`. */
export function DialogBody({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:p-6">
      {children}
    </div>
  );
}

/** Pinned action row of an `OfficeDialog`; actions trail, the primary last. */
export function DialogFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-brand-border border-t px-4 py-3 sm:px-6">
      {children}
    </div>
  );
}
