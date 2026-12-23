"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { ChevronRight, Plus } from "lucide-react";
import { type ComponentProps, type FormEvent, type ReactNode, useId, useState } from "react";
import { useFieldMessage } from "@/components/portal/formChecksContext";
import { FieldMessage, PortalForm } from "@/components/portal/PortalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import { ControlledDialogClose, ControlledDialogTitle } from "@/components/ui/application-dialog";
import {
  describeOfficeCheck,
  ENFORCEMENT_LABELS,
  formatOfficeDateTime,
  formatWorkDate,
  NETWORK_REASON_SHORT,
} from "@/lib/officeCheckIn/presentation";
import { hasOwnKey } from "@/lib/runtimeValues";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { Panel } from "../portalWorkspaceListUi";
import {
  DialogBody,
  DialogFooter,
  FIELD_HINT,
  FIELD_LABEL,
  OfficeDialog,
  ServerError,
  ToneBadge,
} from "./OfficeCheckInParts";
import { OfficeSettingsDialog } from "./OfficeSettingsDialog";
import { OfficeStaffDialog } from "./OfficeStaffDialog";
import type { OfficeCheckInOverview, OverviewOffice } from "./officeCheckInTypes";

const OFFICE_CODE_PATTERN = /^[A-Z0-9-]{2,12}$/;
const INPUT = "portal-input text-base sm:text-sm";

function OfficeRow({
  office,
  onEdit,
  onStaff,
}: {
  office: OverviewOffice;
  onEdit: (id: string) => void;
  onStaff: (id: string) => void;
}) {
  const nameId = useId();
  const edit = () => onEdit(office.id);
  const staff = () => onStaff(office.id);
  const mode = office.rule ? ENFORCEMENT_LABELS[office.rule.enforcementMode] : null;
  return (
    <li className="grid gap-x-6 gap-y-2 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_9rem_8.5rem] md:items-center">
      <div className="min-w-0">
        <h3 className="break-words font-medium text-brand-dark text-sm" id={nameId}>
          {office.name}
        </h3>
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
          {[office.code, office.city].filter(Boolean).join(" · ")}
        </p>
      </div>
      <p className="text-brand-dark text-sm">
        {describeOfficeCheck(office.rule?.requirement ?? "not_configured")}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {office.active ? null : <ToneBadge label="Inactive" tone="gray" />}
        {mode ? (
          <ToneBadge
            label={mode}
            tone={office.rule?.enforcementMode === "enforce" ? "blue" : "gray"}
          />
        ) : (
          <ToneBadge label="Not set up" tone="amber" />
        )}
      </div>
      <div className="flex flex-wrap gap-1 max-md:-ms-2.5 md:-me-2.5 md:justify-end">
        <button
          aria-describedby={nameId}
          className="portal-quiet-btn mr-0! tabular-nums"
          onClick={staff}
          type="button"
        >
          Staff ({office.assignedStaff})
        </button>
        <button
          aria-label={`Edit ${office.name}`}
          className="portal-quiet-btn mr-0!"
          onClick={edit}
          type="button"
        >
          Edit
        </button>
      </div>
    </li>
  );
}

function OfficeField({
  fieldKey,
  hint,
  label,
  mono = false,
  onChange,
  ...input
}: {
  fieldKey: "city" | "code" | "name";
  hint?: string;
  label: ReactNode;
  mono?: boolean;
  onChange: (value: string) => void;
} & Omit<ComponentProps<"input">, "onChange">) {
  const id = useId();
  const message = useFieldMessage(id);
  const describedBy = [hint && `${id}-hint`, message && `${id}-message`].filter(Boolean).join(" ");
  return (
    <div className="grid content-start gap-1.5">
      <label className={FIELD_LABEL} htmlFor={id}>
        {label}
      </label>
      <input
        {...input}
        aria-describedby={describedBy || undefined}
        aria-invalid={message ? true : undefined}
        className={`${INPUT} aria-[invalid=true]:border-portal-danger ${mono ? "font-mono uppercase" : ""}`}
        data-field-key={fieldKey}
        id={id}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {hint ? (
        <p className={FIELD_HINT} id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
      <FieldMessage fieldId={id} id={`${id}-message`} />
    </div>
  );
}

function AddOfficeForm({
  onBusyChange,
  onCreated,
}: {
  onBusyChange: (busy: boolean) => void;
  onCreated: (id: string) => void;
}) {
  const toast = usePortalToast();
  const createOffice = useMutation(api.crm.officeCheckInAdmin.createOffice);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [city, setCity] = useState("");
  useReportUnsavedChanges(Boolean(name || code || city));
  const [serverError, setServerError] = useState("");
  const [saving, setSaving] = useState(false);
  const normalizedCode = code.trim().toUpperCase();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) {
      return;
    }
    setServerError("");
    setSaving(true);
    onBusyChange(true);
    try {
      const officeId = await createOffice({
        city: city.trim() || undefined,
        code: normalizedCode,
        name: name.trim(),
      });
      toast.success(`${name.trim()} added. Now choose what it checks.`);
      onCreated(officeId);
    } catch (error) {
      setServerError(formatConvexError(error, "Couldn't add the office. Try again."));
    }
    setSaving(false);
    onBusyChange(false);
  };
  return (
    <PortalForm
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={submit}
      problems={() => ({
        code: OFFICE_CODE_PATTERN.test(normalizedCode)
          ? null
          : "Enter a short code of 2–12 letters, digits or dashes.",
        name: name.trim().length < 2 ? "Enter a name of 2 letters or more." : null,
      })}
    >
      <DialogBody>
        <ControlledDialogTitle className="text-pretty font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight">
          Add an office
        </ControlledDialogTitle>
        <div className="mt-5 grid gap-4">
          <OfficeField
            fieldKey="name"
            label="Name"
            onChange={setName}
            placeholder="Thane office"
            value={name}
          />
          <div className="grid grid-cols-2 gap-3">
            <OfficeField
              autoCapitalize="characters"
              fieldKey="code"
              hint="Shown in the history."
              label="Short code"
              maxLength={12}
              mono
              onChange={setCode}
              placeholder="THN"
              spellCheck={false}
              value={code}
            />
            <OfficeField
              fieldKey="city"
              label={
                <>
                  City <span className="font-normal text-brand-muted">(optional)</span>
                </>
              }
              onChange={setCity}
              value={city}
            />
          </div>
          <ServerError message={serverError} />
        </div>
      </DialogBody>
      <DialogFooter>
        <ControlledDialogClose className="portal-outline-btn" disabled={saving} type="button">
          Cancel
        </ControlledDialogClose>
        <button
          aria-busy={saving || undefined}
          className="portal-primary-btn"
          disabled={saving}
          type="submit"
        >
          <SteadyLabel label="Add office" saving={saving} savingLabel="Adding…" />
        </button>
      </DialogFooter>
    </PortalForm>
  );
}

function AddOfficeDialog({
  onClose,
  onCreated,
  open,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
  open: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <OfficeDialog busy={busy} onClose={onClose} open={open}>
      {open ? <AddOfficeForm onBusyChange={setBusy} onCreated={onCreated} /> : null}
    </OfficeDialog>
  );
}

function RecentChanges({
  overview,
  timeZone,
}: {
  overview: OfficeCheckInOverview;
  timeZone: string;
}) {
  if (overview.recentAudit.length === 0) {
    return <p className="text-brand-muted text-sm">No changes recorded yet.</p>;
  }
  return (
    <ul className="divide-y divide-brand-border">
      {overview.recentAudit.map((event) => (
        <li className="grid gap-0.5 py-2.5 text-sm" key={event.id}>
          <span className="text-brand-dark">
            <span className="text-brand-muted tabular-nums">
              {formatOfficeDateTime(event.at, timeZone)}
            </span>{" "}
            · {event.actorName}: {event.summary}
          </span>
          {event.reason ? (
            <span className="text-[length:var(--portal-meta-size)] text-brand-muted">
              Reason: {event.reason}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function shortReasons(reasons: readonly string[]) {
  return reasons
    .map((reason) =>
      hasOwnKey(NETWORK_REASON_SHORT, reason) ? NETWORK_REASON_SHORT[reason] : reason
    )
    .join(", ");
}

function UnmatchedNetworks({ overview }: { overview: OfficeCheckInOverview }) {
  const officeNames = new Map<string, string>(
    overview.offices.map((office) => [office.id, office.name])
  );
  if (overview.unmatchedNetworks.length === 0) {
    return <p className="text-brand-muted text-sm">None yet. They appear after people check in.</p>;
  }
  return (
    <ul className="divide-y divide-brand-border">
      {overview.unmatchedNetworks.map((entry) => (
        <li className="grid gap-0.5 py-2.5 text-sm" key={`${entry.officeId}|${entry.prefix}`}>
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="break-all font-mono text-[length:var(--portal-meta-size)] text-brand-dark">
              {entry.prefix}
            </span>
            <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              Seen {entry.count} {entry.count === 1 ? "time" : "times"}, last{" "}
              {formatWorkDate(entry.lastWorkDate)}
            </span>
          </span>
          <span className="text-[length:var(--portal-meta-size)] text-brand-muted">
            {officeNames.get(entry.officeId) ?? "Unknown office"} · {shortReasons(entry.reasons)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function HistorySection({
  overview,
  timeZone,
}: {
  overview: OfficeCheckInOverview;
  timeZone: string;
}) {
  return (
    <details className="group border-brand-border border-t pt-2">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-heading font-semibold text-base text-brand-dark [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="size-4 text-brand-muted transition-transform group-open:rotate-90"
        />
        History and pilot networks
      </summary>
      <div className="grid gap-6 pt-2 pb-3 lg:grid-cols-2">
        <section aria-labelledby="office-setup-history" className="min-w-0">
          <h3 className={FIELD_LABEL} id="office-setup-history">
            Recent changes
          </h3>
          <p className={FIELD_HINT}>The latest 25 changes. Times in {timeZone}.</p>
          <div className="mt-2">
            <RecentChanges overview={overview} timeZone={timeZone} />
          </div>
        </section>
        <section aria-labelledby="office-setup-networks" className="min-w-0">
          <h3 className={FIELD_LABEL} id="office-setup-networks">
            Unmatched networks seen during the pilot
          </h3>
          <p className={FIELD_HINT}>
            Internet addresses people checked in from that didn't match their office. Use them with
            IT to find each office's real address. An address alone doesn't prove where someone was.
          </p>
          <div className="mt-2">
            <UnmatchedNetworks overview={overview} />
          </div>
        </section>
      </div>
    </details>
  );
}

/** Office setup: each office as a row, with its settings and staff behind one dialog each. */
export function OfficeSetupPanel({
  overview,
  timeZone,
}: {
  overview: OfficeCheckInOverview | undefined;
  timeZone: string;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  if (!overview) {
    return (
      <Panel title="Offices">
        <p className="text-brand-muted text-sm" role="status">
          Loading offices…
        </p>
      </Panel>
    );
  }
  const find = (id: string | null) => overview.offices.find((office) => office.id === id) ?? null;
  const openAdd = () => setAdding(true);
  const closeAdd = () => setAdding(false);
  const created = (id: string) => {
    setAdding(false);
    setEditingId(id);
  };
  const closeEdit = () => setEditingId(null);
  const closeStaff = () => setStaffId(null);
  return (
    <div className="space-y-6">
      <Panel
        action={
          <button className="portal-small-btn shrink-0" onClick={openAdd} type="button">
            <Plus aria-hidden="true" className="size-3.5" />
            Add office
          </button>
        }
        subtitle="What each office checks when people clock in, and who works there."
        title="Offices"
      >
        {overview.offices.length === 0 ? (
          <p className="text-brand-muted text-sm">
            No offices yet. Add the first office, then choose what it checks.
          </p>
        ) : (
          <ul className="divide-y divide-brand-border border-brand-border border-y">
            {overview.offices.map((office) => (
              <OfficeRow
                key={office.id}
                office={office}
                onEdit={setEditingId}
                onStaff={setStaffId}
              />
            ))}
          </ul>
        )}
      </Panel>
      <HistorySection overview={overview} timeZone={timeZone} />
      <AddOfficeDialog onClose={closeAdd} onCreated={created} open={adding} />
      <OfficeSettingsDialog office={find(editingId)} onClose={closeEdit} />
      <OfficeStaffDialog office={find(staffId)} onClose={closeStaff} overview={overview} />
    </div>
  );
}
