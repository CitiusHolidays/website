"use client";

import { Check, ChevronDown, CircleAlert, RotateCcw } from "lucide-react";
import { type ChangeEvent, useId, useState } from "react";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import { SavingFields } from "@/components/portal/SavingFields";
import { cn } from "@/lib/utils";
import { Badge } from "../workspace/portalWorkspaceListUi";
import type {
  ControlStatusFilter,
  OperationalAuditEvent,
  OperationalChangeSet,
  OperationalControlKey,
  OperationalControlRow,
  OperationalTargetIdentity,
  PersistedControlState,
  ProductionTestRecipe,
  ProductionTestResult,
  ProductionTestRun,
  RecordedControlKey,
  RestorationChoice,
  StoredControlState,
} from "./operationalControlViewModel";
import {
  isControlStatusFilter,
  isRestorationChoice,
  isTemporary,
  persistedStateForConfiguredState,
  savedSettingNeeds,
  switchStandsOn,
} from "./operationalControlViewModel";

const INDIA_DATE_TIME_FORMAT = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

function formatTimestamp(value?: number) {
  return value ? INDIA_DATE_TIME_FORMAT.format(value) : "—";
}

const FULL_SOURCE_REVISION = /^[0-9a-f]{40}$/i;

/** A full 40-character source revision shows its 7-character prefix; other identities stay whole. */
function shortRevision(revision: string) {
  return FULL_SOURCE_REVISION.test(revision) ? revision.slice(0, 7) : revision;
}

function targetSummary(identity: OperationalTargetIdentity) {
  return [
    identity.targetEnvironment,
    identity.targetDeployment,
    `rev ${shortRevision(identity.targetRevision)}`,
  ].join(" · ");
}

const onOrOff = (enabled: boolean) => (enabled ? "on" : "off");

/** `control`: where it is known, the default also says whether that is on or off. A past change did not record it. */
function stateLabel(state: StoredControlState, control?: OperationalControlRow) {
  if (state === "default" || state === "safe_default") {
    return control ? `Default, which is ${onOrOff(control.standardEnabled)}` : "Default setting";
  }
  return state === "disabled" ? "Paused" : "Available";
}

function controlSourceLabel(source: string) {
  switch (source) {
    case "configured_default":
    case "pre_activation_standard":
      return "the default setting";
    case "explicit_disabled":
      return "paused by an Admin";
    case "explicit_enabled":
      return "switched on by an Admin";
    case "prerequisite_disabled":
      return "blocked by another feature";
    case "no_recipients":
      return "nobody to send it to";
    case "corrupt_safe_default":
    case "expired_safe_default":
    case "missing_safe_default":
      return "the saved setting cannot be used";
    default:
      return "unavailable";
  }
}

/** "Now off: paused by an Admin.", and the step when the stored setting is of no use. */
function currentResult(control: OperationalControlRow) {
  const source = controlSourceLabel(control.source);
  if (control.effectiveEnabled === null) {
    return `Now: ${source}.`;
  }
  const step = { admin: " Set it again.", developer: " Ask a developer to repair it.", none: "" }[
    savedSettingNeeds(control) ?? "none"
  ];
  return `Now ${onOrOff(control.effectiveEnabled)}: ${source}.${step}`;
}

function effectDispositionLabel(disposition: string) {
  switch (disposition) {
    case "created":
      return "Created";
    case "duplicate":
      return "Already done, so not done twice";
    case "failed":
      return "Failed";
    case "not_applicable":
      return "Not needed";
    case "queued":
      return "Started";
    case "suppressed":
      return "Not done: a feature is switched off";
    case "throttled":
      return "Not done: too many requests at once";
    default:
      return "Recorded";
  }
}

/** Where something was done on the default setting, that default was on. */
function receiptReasonLabel({ disposition, reason }: OperationalReceipt) {
  const happened = ["created", "duplicate", "not_applicable", "queued", "throttled"].includes(
    disposition
  );
  return happened && (reason === "configured_default" || reason === "pre_activation_standard")
    ? "on by default"
    : controlSourceLabel(reason);
}

function changeSetActivityLabel(status: OperationalChangeSet["status"]) {
  if (status === "restored") {
    return "Went back automatically, as planned";
  }
  if (status === "restoration_failed") {
    return "Could not go back automatically";
  }
  if (status === "undone") {
    return "Undo completed";
  }
  return "Changes applied";
}

function auditActivityLabel(action: OperationalAuditEvent["action"]) {
  switch (action) {
    case "change_set_applied":
      return "Changes applied";
    case "change_set_restoration_failed":
      return "Could not go back automatically";
    case "change_set_restored":
      return "Went back automatically, as planned";
    case "change_set_undone":
      return "Latest change undone";
    case "catalog_migrated":
      return "Feature list updated with a new version of the CRM";
    case "plane_activated":
      return "Live controls switched on for this site";
    default:
      return "Other activity";
  }
}

export function OperationalTargetBanner({
  identity,
}: {
  identity: OperationalTargetIdentity | undefined;
}) {
  if (!identity) {
    return (
      <div className="border-brand-border border-y py-3 text-brand-muted text-sm">
        Checking which site this changes…
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 border-brand-border border-y text-sm">
      <p className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-brand-muted">Changes apply to</span>
        <span className="font-semibold text-brand-dark capitalize">
          {identity.targetEnvironment}
        </span>
        <span aria-hidden="true" className="text-brand-muted">
          ·
        </span>
        <span className="break-all font-mono text-brand-dark">{identity.targetDeployment}</span>
        <span aria-hidden="true" className="text-brand-muted">
          ·
        </span>
        <span className="font-mono text-brand-dark">
          rev {shortRevision(identity.targetRevision)}
        </span>
      </p>
      <details className="text-[length:var(--portal-meta-size)]">
        <summary className="flex min-h-11 cursor-pointer items-center text-brand-muted">
          Full revision
        </summary>
        <p className="break-all pb-2 font-mono text-brand-dark">{identity.targetRevision}</p>
      </details>
    </div>
  );
}

function ControlSwitch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      aria-checked={checked}
      aria-label={(checked ? "Pause " : "Make available ") + label}
      className={cn(
        "relative h-11 w-14 shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:outline-offset-2",
        disabled && "cursor-not-allowed opacity-45"
      )}
      disabled={disabled}
      onClick={onChange}
      role="switch"
      type="button"
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-2 left-1 h-7 w-12 rounded-full border transition-colors",
          checked ? "border-citius-blue bg-citius-blue" : "border-portal-control bg-brand-light"
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-2.5 left-1.5 size-6 rounded-full transition-transform",
          checked ? "translate-x-5 bg-white" : "bg-portal-control"
        )}
      />
    </button>
  );
}

function offByDefault(control: OperationalControlRow) {
  return (
    control.configuredState === "normal" && !control.standardEnabled && !savedSettingNeeds(control)
  );
}

function statusChip(control: OperationalControlRow, staged?: PersistedControlState) {
  if (staged) {
    return { label: `Not applied yet: ${stateLabel(staged, control)}`, tone: "blue" };
  }
  if (control.blockedBy.length > 0) {
    return { label: "Off: needs another feature", tone: "amber" };
  }
  const needs = savedSettingNeeds(control);
  if (needs) {
    const now = control.effectiveEnabled ? "On" : "Off";
    return {
      label: `${now}: ${needs === "developer" ? "needs a developer" : "set it again"}`,
      tone: "amber",
    };
  }
  if (isTemporary(control)) {
    return { label: "Temporary", tone: "blue" };
  }
  if (control.configuredState === "paused") {
    return { label: "Paused", tone: "gray" };
  }
  if (offByDefault(control)) {
    return { label: "Off by default", tone: "gray" };
  }
  return { label: "Available", tone: "green" };
}

function OperationalControlRowItem({
  control,
  labelsByKey,
  onStage,
  staged,
}: {
  control: OperationalControlRow;
  labelsByKey: ReadonlyMap<RecordedControlKey, string>;
  onStage: (control: OperationalControlRow, state: PersistedControlState) => void;
  staged?: PersistedControlState;
}) {
  const configured = staged ?? persistedStateForConfiguredState(control.configuredState);
  const checked = switchStandsOn(control, staged);
  const chip = statusChip(control, staged);
  const toggle = () => onStage(control, checked ? "disabled" : "enabled");
  const normal = () => onStage(control, "default");
  return (
    <div className="grid gap-3 py-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-semibold text-brand-dark text-sm">{control.label}</h4>
          <Badge label={chip.label} tone={chip.tone} />
        </div>
        <p className="mt-1 text-brand-muted text-sm">{control.description}</p>
        {control.blockedBy.length > 0 ? (
          <p className="mt-1 text-[length:var(--portal-meta-size)] text-portal-attention">
            It stays off until{" "}
            {control.blockedBy.map((key) => labelsByKey.get(key) ?? key).join(", ")}{" "}
            {control.blockedBy.length === 1 ? "is" : "are"} available, even when you switch it on.
          </p>
        ) : null}
        <details className="text-[length:var(--portal-meta-size)]">
          <summary className="flex min-h-11 cursor-pointer items-center text-brand-muted md:min-h-9">
            Technical details
          </summary>
          <p className="mt-1 text-brand-muted">
            {currentResult(control)} For a developer: {control.enforcement}, revision{" "}
            {control.revision}.
            {control.updatedByName
              ? " Last changed by " +
                control.updatedByName +
                " on " +
                formatTimestamp(control.updatedAt) +
                "."
              : ""}
          </p>
        </details>
      </div>
      <div className="flex items-center justify-end gap-2">
        <button
          className="portal-quiet-btn min-h-11 gap-1.5 disabled:text-brand-muted disabled:opacity-60"
          disabled={configured === "default"}
          onClick={normal}
          type="button"
        >
          <RotateCcw aria-hidden="true" className="size-3.5" />
          Use the default, which is {onOrOff(control.standardEnabled)}
        </button>
        <ControlSwitch
          checked={checked}
          disabled={control.availability !== "available"}
          label={control.label}
          onChange={toggle}
        />
      </div>
    </div>
  );
}

/** A control needs attention when it differs from plain availability or has a pending change. */
function controlNeedsAttention(control: OperationalControlRow, staged?: PersistedControlState) {
  return (
    staged !== undefined ||
    control.blockedBy.length > 0 ||
    savedSettingNeeds(control) !== null ||
    isTemporary(control) ||
    control.configuredState === "paused"
  );
}

function controlGroupSummary(
  rows: readonly OperationalControlRow[],
  staged: ReadonlyMap<OperationalControlKey, PersistedControlState>
) {
  const total = `${rows.length} ${rows.length === 1 ? "control" : "controls"}`;
  const needs = rows.map(savedSettingNeeds);
  const forDeveloper = needs.filter((who) => who === "developer").length;
  const counts = [
    [forDeveloper === 1 ? "needs a developer" : "need a developer", forDeveloper],
    ["to set again", needs.filter((who) => who === "admin").length],
    ["paused", rows.filter((row) => row.configuredState === "paused").length],
    ["off by default", rows.filter(offByDefault).length],
    ["blocked", rows.filter((row) => row.blockedBy.length > 0).length],
    ["temporary", rows.filter(isTemporary).length],
    ["not applied yet", rows.filter((row) => staged.has(row.key)).length],
  ] as const;
  const details = counts.flatMap(([label, count]) => (count > 0 ? [`${count} ${label}`] : []));
  return details.length > 0 ? `${total} · ${details.join(" · ")}` : `${total} · all available`;
}

function OperationalControlGroup({
  category,
  controlLabels,
  expanded,
  onStage,
  onToggle,
  rows,
  staged,
}: {
  category: string;
  controlLabels: ReadonlyMap<RecordedControlKey, string>;
  expanded: boolean;
  onStage: (control: OperationalControlRow, state: PersistedControlState) => void;
  onToggle: (category: string) => void;
  rows: readonly OperationalControlRow[];
  staged: ReadonlyMap<OperationalControlKey, PersistedControlState>;
}) {
  const panelId = useId();
  const needsAttention = rows.some((row) => controlNeedsAttention(row, staged.get(row.key)));
  return (
    <section>
      <h3 className="font-heading font-semibold text-base text-brand-dark">
        <button
          aria-controls={panelId}
          aria-expanded={expanded}
          className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:outline-offset-2"
          onClick={() => onToggle(category)}
          type="button"
        >
          <span>{category}</span>
          <span
            className={cn(
              "flex items-center gap-2 font-normal font-sans text-[length:var(--portal-meta-size)]",
              needsAttention ? "text-brand-dark" : "text-brand-muted"
            )}
          >
            {controlGroupSummary(rows, staged)}
            <ChevronDown
              aria-hidden="true"
              className={cn("size-4 shrink-0 text-brand-muted", expanded && "rotate-180")}
            />
          </span>
        </button>
      </h3>
      <div
        className="divide-y divide-brand-border border-brand-border border-t ps-4"
        hidden={!expanded}
        id={panelId}
      >
        {expanded
          ? rows.map((control) => (
              <OperationalControlRowItem
                control={control}
                key={control.key}
                labelsByKey={controlLabels}
                onStage={onStage}
                staged={staged.get(control.key)}
              />
            ))
          : null}
      </div>
    </section>
  );
}

export function OperationalControlCatalog({
  controlLabels,
  controls,
  filter,
  onFilterChange,
  onSearchChange,
  onStage,
  search,
  staged,
}: {
  controlLabels: ReadonlyMap<RecordedControlKey, string>;
  controls: OperationalControlRow[];
  filter: ControlStatusFilter;
  onFilterChange: (value: ControlStatusFilter) => void;
  onSearchChange: (value: string) => void;
  onStage: (control: OperationalControlRow, state: PersistedControlState) => void;
  search: string;
  staged: ReadonlyMap<OperationalControlKey, PersistedControlState>;
}) {
  // An explicit open/close choice per category wins over the attention default, so a group the
  // Admin is working in never collapses under them when a staged change is withdrawn.
  const [openChoices, setOpenChoices] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const handleSearch = (event: ChangeEvent<HTMLInputElement>) => onSearchChange(event.target.value);
  const handleFilter = (event: ChangeEvent<HTMLSelectElement>) => {
    if (isControlStatusFilter(event.target.value)) {
      onFilterChange(event.target.value);
    }
  };
  const narrowed = search.trim().length > 0 || filter !== "all";
  const grouped = new Map<string, OperationalControlRow[]>();
  for (const control of controls) {
    const rows = grouped.get(control.category) ?? [];
    rows.push(control);
    grouped.set(control.category, rows);
  }
  // Searching, filtering or a single group leaves nothing to scan past, so those start open.
  const isExpanded = (category: string, rows: readonly OperationalControlRow[]) =>
    openChoices.get(category) ??
    (narrowed ||
      grouped.size === 1 ||
      rows.some((row) => controlNeedsAttention(row, staged.get(row.key))));
  const toggleGroup = (category: string) => {
    const rows = grouped.get(category) ?? [];
    const next = !isExpanded(category, rows);
    setOpenChoices((current) => new Map(current).set(category, next));
  };
  const stageInGroup = (control: OperationalControlRow, state: PersistedControlState) => {
    setOpenChoices((current) => new Map(current).set(control.category, true));
    onStage(control, state);
  };
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_13rem]">
        <PortalSearchField
          label="Search feature controls"
          onChange={handleSearch}
          placeholder="Search features"
          value={search}
        />
        <label>
          <span className="sr-only">Filter feature controls</span>
          <select className="portal-input" onChange={handleFilter} value={filter}>
            <option value="all">All controls</option>
            <option value="paused">Paused</option>
            <option value="blocked">Blocked</option>
            <option value="temporary">Temporary</option>
            <option value="changed">Changes not applied yet</option>
          </select>
        </label>
      </div>
      {grouped.size > 0 ? (
        <div className="divide-y divide-brand-border border-brand-border border-y">
          {Array.from(grouped.entries()).map(([category, rows]) => (
            <OperationalControlGroup
              category={category}
              controlLabels={controlLabels}
              expanded={isExpanded(category, rows)}
              key={category}
              onStage={stageInGroup}
              onToggle={toggleGroup}
              rows={rows}
              staged={staged}
            />
          ))}
        </div>
      ) : (
        <p className="border-brand-border border-y py-4 text-brand-muted text-sm">
          No controls match this view.
        </p>
      )}
    </div>
  );
}

const REVIEW_CLASS =
  "scroll-mt-20 scroll-mb-24 rounded-xl border border-portal-control p-4 md:scroll-my-6 md:p-5";

/** A review opens in the page's flow, so it covers nothing; bring it into view where it opened. */
function showOnOpen(node: HTMLElement | null) {
  node?.scrollIntoView?.({ block: "nearest" });
}

export function ChangeSetReviewPanel({
  allControls,
  changes,
  controlLabels,
  identity,
  onApply,
  onCancel,
  onReasonChange,
  onRestorationChange,
  pending,
  reason,
  restoration,
}: {
  allControls: OperationalControlRow[];
  changes: Array<{ control: OperationalControlRow; state: PersistedControlState }>;
  controlLabels: ReadonlyMap<RecordedControlKey, string>;
  identity: OperationalTargetIdentity;
  onApply: () => void;
  onCancel: () => void;
  onReasonChange: (value: string) => void;
  onRestorationChange: (value: RestorationChoice) => void;
  pending: boolean;
  reason: string;
  restoration: RestorationChoice;
}) {
  return (
    <section aria-busy={pending} className={REVIEW_CLASS} ref={showOnOpen}>
      <h3 className="font-heading font-semibold text-base text-brand-dark">Review and apply</h3>
      <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
        {changes.length === 1
          ? "If somebody changed this feature in the meantime, nothing is applied."
          : `These ${changes.length} changes are applied together. If somebody changed one of these features in the meantime, none of them is applied.`}
      </p>
      <div className="mt-3 divide-y divide-brand-border border-brand-border border-y">
        {changes.map(({ control, state }) => {
          const affectedControls =
            state === "disabled"
              ? allControls.filter((candidate) => candidate.dependencies.includes(control.key))
              : [];
          return (
            <div className="py-2.5 text-sm" key={control.key}>
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <span className="font-medium text-brand-dark">{control.label}</span>
                <span className="text-brand-muted">
                  {savedSettingNeeds(control)
                    ? `Now ${onOrOff(control.effectiveEnabled === true)}`
                    : stateLabel(
                        persistedStateForConfiguredState(control.configuredState),
                        control
                      )}{" "}
                  → {stateLabel(state, control)}
                </span>
              </div>
              {control.dependencies.length > 0 ? (
                <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
                  Requires {control.dependencies.map((key) => controlLabels.get(key)).join(", ")}.
                </p>
              ) : null}
              {affectedControls.length > 0 ? (
                <p className="mt-1 text-[length:var(--portal-meta-size)] text-portal-attention">
                  This also makes {affectedControls.map((entry) => entry.label).join(", ")}{" "}
                  unavailable.
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="mt-4 text-sm">
        <p className="font-medium text-brand-dark">Where this changes</p>
        <p className="mt-1 break-all text-[length:var(--portal-meta-size)] text-brand-muted">
          {identity.targetEnvironment} · {identity.targetDeployment} · {identity.targetRevision}
        </p>
      </div>
      <SavingFields
        className="mt-4 grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_14rem]"
        saving={pending}
      >
        <label className="text-brand-dark text-sm">
          <span className="font-medium">Why are you making this change?</span>
          <textarea
            className="portal-input portal-field mt-1.5 min-h-28! resize-y py-2.5!"
            onChange={(event) => onReasonChange(event.target.value)}
            placeholder="Required. Say why, for whoever reads this later."
            value={reason}
          />
        </label>
        <label className="text-brand-dark text-sm">
          <span className="font-medium">Restore the previous state</span>
          <select
            className="portal-input mt-1.5"
            onChange={(event) => {
              if (isRestorationChoice(event.target.value)) {
                onRestorationChange(event.target.value);
              }
            }}
            value={restoration}
          >
            <option value="none">Only when I undo it</option>
            <option value="30m">After 30 minutes</option>
            <option value="2h">After 2 hours</option>
            <option value="24h">After 24 hours</option>
          </select>
          <p className="mt-2 text-[length:var(--portal-meta-size)] text-brand-muted">
            {restoration === "none"
              ? "Nothing goes back automatically."
              : "At that time every feature above goes back to what it was."}
          </p>
        </label>
      </SavingFields>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          className="portal-outline-btn min-h-11"
          disabled={pending}
          onClick={onCancel}
          type="button"
        >
          Keep editing
        </button>
        <button
          className="portal-primary-btn min-h-11 disabled:opacity-60"
          disabled={pending || reason.trim().length === 0}
          onClick={onApply}
          type="button"
        >
          {pending ? "Applying…" : "Apply changes now"}
        </button>
      </div>
    </section>
  );
}

function resultTone(status: ProductionTestResult["status"]) {
  if (status === "passed") {
    return "green";
  }
  if (status === "skipped") {
    return "gray";
  }
  return "red";
}

type ChangeSetResultTone = "failed" | "success";

function changeSetResultTone(status: OperationalChangeSet["status"]): ChangeSetResultTone {
  return status === "restoration_failed" ? "failed" : "success";
}

const RESULT_ICON_CLASSES = {
  failed: "text-portal-danger",
  success: "text-portal-success",
} satisfies Record<ChangeSetResultTone, string>;

export function LatestChangeReceipt({
  changeSet,
  controlLabels,
}: {
  changeSet?: OperationalChangeSet;
  controlLabels: ReadonlyMap<RecordedControlKey, string>;
}) {
  if (!changeSet) {
    return null;
  }
  const tone = changeSetResultTone(changeSet.status);
  const ResultIcon = tone === "failed" ? CircleAlert : Check;
  const reversed = changeSet.status === "restored" || changeSet.status === "undone";
  return (
    <section className="flex items-start gap-3" data-result-tone={tone} role="status">
      <ResultIcon
        aria-hidden="true"
        className={cn("mt-0.5 size-5 shrink-0", RESULT_ICON_CLASSES[tone])}
      />
      <div className="min-w-0 flex-1">
        <div className="min-w-0">
          <h3 className="font-heading font-semibold text-base text-brand-dark">
            {changeSetActivityLabel(changeSet.status)}
          </h3>
          <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
            Most recent result · {changeSet.resolvedByName ?? changeSet.appliedByName} ·{" "}
            {formatTimestamp(changeSet.restoredAt ?? changeSet.appliedAt)}
          </p>
          {tone === "failed" ? (
            <p className="mt-2 text-portal-danger text-sm">
              {changeSet.changes.length === 1
                ? "This feature did not go back. If it should, change it here by hand."
                : "These features did not go back. If they should, change them here by hand."}
            </p>
          ) : null}
        </div>
        <ul className="mt-2 space-y-1 text-brand-dark text-sm">
          {changeSet.changes.map((change) => (
            <li key={change.key}>
              {controlLabels.get(change.key) ?? change.key}:{" "}
              {stateLabel(reversed ? change.after.state : change.before.state)} →{" "}
              {stateLabel(reversed ? change.before.state : change.after.state)}
            </li>
          ))}
        </ul>
        <p className="mt-2 whitespace-pre-wrap text-brand-muted text-sm">{changeSet.reason}</p>
        {changeSet.resolutionReason ? (
          <p className="mt-2 whitespace-pre-wrap text-brand-muted text-sm">
            {changeSet.resolutionReason}
          </p>
        ) : null}
        <p className="mt-2 text-[length:var(--portal-meta-size)] text-brand-muted">
          {targetSummary(changeSet)}
          {changeSet.status === "applied" && changeSet.restorationAt
            ? ` · Restores ${formatTimestamp(changeSet.restorationAt)}`
            : ""}
        </p>
        <details className="mt-1 text-[length:var(--portal-meta-size)]">
          <summary className="flex min-h-11 cursor-pointer items-center text-brand-muted">
            Record IDs
          </summary>
          <p className="break-all text-brand-muted">
            Full revision {changeSet.targetRevision} · Change set {changeSet._id} · Audit{" "}
            {changeSet.auditEventId}
            {changeSet.resolutionAuditEventId
              ? ` · Resolution audit ${changeSet.resolutionAuditEventId}`
              : ""}
          </p>
        </details>
      </div>
    </section>
  );
}

function TestRecipeChoice({
  checked,
  disabled,
  onToggle,
  recipe,
}: {
  checked: boolean;
  disabled: boolean;
  onToggle: (id: ProductionTestRecipe["id"]) => void;
  recipe: ProductionTestRecipe;
}) {
  return (
    <label
      className={cn(
        "flex min-w-0 gap-3 rounded-lg py-2 transition-colors motion-reduce:transition-none",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-brand-light"
      )}
    >
      <input
        checked={checked}
        className="mt-0.5 size-4 shrink-0 accent-citius-blue"
        disabled={disabled}
        onChange={() => onToggle(recipe.id)}
        type="checkbox"
      />
      <span>
        <span className="font-medium text-brand-dark text-sm">{recipe.label}</span>
        <span className="mt-0.5 block text-[length:var(--portal-meta-size)] text-brand-muted">
          {recipe.description}
        </span>
      </span>
    </label>
  );
}

const SCHEDULED_RECIPE_PREFIX = "scheduled_job:";

function runButtonLabel(selectedCount: number, pending: boolean, recipesLoading: boolean) {
  if (recipesLoading) {
    return "Loading checks…";
  }
  if (pending) {
    return "Running checks…";
  }
  return `Run ${selectedCount} selected ${selectedCount === 1 ? "check" : "checks"}`;
}

/** Completed runs whose actor, note, status, target or recipes contain the search. */
function completedRunsMatching(history: ProductionTestRun[], search: string) {
  const term = search.trim().toLocaleLowerCase();
  return history.filter(
    (run) =>
      run.status !== "running" &&
      (!term ||
        [
          run.actorName,
          run.note,
          run.status,
          run.targetDeployment,
          run.targetEnvironment,
          run.targetRevision,
          ...run.recipeIds,
        ]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(term))
  );
}

function ActiveRunRecovery({
  activeRuns,
  onResume,
  pending,
}: {
  activeRuns: ProductionTestRun[];
  onResume: (runId: ProductionTestRun["_id"]) => void;
  pending: boolean;
}) {
  if (activeRuns.length === 0) {
    return null;
  }
  return (
    <section className="border-brand-border border-b pb-6" role="status">
      <h3 className="flex items-center gap-2.5 font-heading font-semibold text-base text-brand-dark">
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full bg-portal-attention-mark"
        />
        Finish a test that stopped
      </h3>
      <p className="mt-1 text-brand-muted text-sm">
        An earlier test is not finished, so you cannot start a new one. Resume it first.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {activeRuns.map((run) => (
          <button
            className="portal-primary-btn min-h-11 disabled:opacity-60"
            disabled={pending}
            key={run._id}
            onClick={() => onResume(run._id)}
            type="button"
          >
            Resume {run.recipeIds.length} {run.recipeIds.length === 1 ? "check" : "checks"}
          </button>
        ))}
      </div>
    </section>
  );
}

function RecipeChoiceGrid({
  className,
  disabled,
  onToggle,
  recipes,
  selected,
}: {
  className: string;
  disabled: boolean;
  onToggle: (id: ProductionTestRecipe["id"]) => void;
  recipes: ProductionTestRecipe[];
  selected: ReadonlySet<ProductionTestRecipe["id"]>;
}) {
  return (
    <div className={className}>
      {recipes.map((recipe) => (
        <TestRecipeChoice
          checked={selected.has(recipe.id)}
          disabled={disabled}
          key={recipe.id}
          onToggle={onToggle}
          recipe={recipe}
        />
      ))}
    </div>
  );
}

function RecipeCatalog({
  disabled,
  onToggle,
  recipes,
  selected,
}: {
  disabled: boolean;
  onToggle: (id: ProductionTestRecipe["id"]) => void;
  recipes: ProductionTestRecipe[] | undefined;
  selected: ReadonlySet<ProductionTestRecipe["id"]>;
}) {
  const majorRecipes =
    recipes?.filter((recipe) => !recipe.id.startsWith(SCHEDULED_RECIPE_PREFIX)) ?? [];
  const scheduledRecipes =
    recipes?.filter((recipe) => recipe.id.startsWith(SCHEDULED_RECIPE_PREFIX)) ?? [];
  return (
    <div className="mt-4 space-y-4">
      {recipes === undefined ? (
        <p className="text-brand-muted text-sm" role="status">
          Loading available checks…
        </p>
      ) : null}
      {recipes?.length === 0 ? (
        <p className="text-brand-muted text-sm">This version of the CRM has no checks to run.</p>
      ) : null}
      {majorRecipes.length > 0 ? (
        <section aria-labelledby="major-feature-checks-heading">
          <h4 className="font-semibold text-brand-dark text-sm" id="major-feature-checks-heading">
            Major feature checks
          </h4>
          <RecipeChoiceGrid
            className="mt-2 grid gap-x-8 gap-y-1 md:grid-cols-2"
            disabled={disabled}
            onToggle={onToggle}
            recipes={majorRecipes}
            selected={selected}
          />
        </section>
      ) : null}
      {scheduledRecipes.length > 0 ? (
        <details className="border-brand-border border-y py-1">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-brand-dark text-sm">
            Scheduled job checks ({scheduledRecipes.length})
          </summary>
          <p className="mb-3 text-[length:var(--portal-meta-size)] text-brand-muted">
            Choose the scheduled jobs you want to check.
          </p>
          <RecipeChoiceGrid
            className="grid gap-x-8 gap-y-1 md:grid-cols-2"
            disabled={disabled}
            onToggle={onToggle}
            recipes={scheduledRecipes}
            selected={selected}
          />
        </details>
      ) : null}
    </div>
  );
}

function LatestResultRow({ result }: { result: ProductionTestResult }) {
  return (
    <div className="py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-brand-dark text-sm">{result.label}</span>
        <Badge
          label={`${result.status[0]?.toUpperCase()}${result.status.slice(1)}`}
          tone={resultTone(result.status)}
        />
        <span className="text-[length:var(--portal-meta-size)] text-brand-muted">
          Cleanup {result.cleanup}
        </span>
        <span className="text-[length:var(--portal-meta-size)] text-brand-muted">
          {result.durationMs} ms
        </span>
      </div>
      <p className="mt-1 text-brand-muted text-sm">{result.detail}</p>
      <ol className="mt-2 space-y-1 text-[length:var(--portal-meta-size)] text-brand-muted">
        {result.steps.map((step) => (
          <li key={step.id}>
            {step.label}: {step.status} — {step.detail}
          </li>
        ))}
      </ol>
      {result.recordedEffects.length > 0 ? (
        <ul className="mt-2 space-y-1 break-words text-[length:var(--portal-meta-size)] text-brand-muted [overflow-wrap:anywhere]">
          {result.recordedEffects.map((effect) => (
            <li key={effect}>{effect}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function LatestResults({ results }: { results: ProductionTestResult[] | null }) {
  if (!results) {
    return null;
  }
  return (
    <section aria-live="polite">
      <h3 className="font-heading font-semibold text-base text-brand-dark">Latest result</h3>
      <div className="mt-2 divide-y divide-brand-border border-brand-border border-y">
        {results.map((result) => (
          <LatestResultRow key={result.recipeId} result={result} />
        ))}
      </div>
    </section>
  );
}

function TestHistoryRun({ run }: { run: ProductionTestRun }) {
  const results = run.results ?? [];
  return (
    <details className="py-3">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
        <span className="font-medium text-brand-dark text-sm">
          {results.length} {results.length === 1 ? "check" : "checks"} by {run.actorName}
        </span>
        <span className="flex items-center gap-2 text-[length:var(--portal-meta-size)] text-brand-muted">
          {formatTimestamp(run.completedAt)} <ChevronDown aria-hidden="true" className="size-4" />
        </span>
      </summary>
      <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
        {run.targetEnvironment} · {run.targetDeployment} · {run.targetRevision}
      </p>
      <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
        Duration {Math.max(0, (run.completedAt ?? run.startedAt) - run.startedAt)} ms
        {run.note ? ` · ${run.note}` : ""}
      </p>
      <ul className="mt-2 space-y-1 text-sm">
        {results.map((result) => (
          <li key={result.recipeId}>
            {result.label}: {result.status}
          </li>
        ))}
      </ul>
    </details>
  );
}

function TestHistory({
  canLoadMore,
  history,
  onLoadMore,
}: {
  canLoadMore: boolean;
  history: ProductionTestRun[];
  onLoadMore: () => void;
}) {
  const [testSearch, setTestSearch] = useState("");
  const completedHistory = completedRunsMatching(history, testSearch);
  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h3 className="font-heading font-semibold text-base text-brand-dark">Test history</h3>
        <PortalSearchField
          label="Search Test Lab history"
          onChange={(event) => setTestSearch(event.target.value)}
          placeholder="Search test history"
          value={testSearch}
          wrapperClassName="min-w-64"
        />
      </div>
      <div className="mt-2 divide-y divide-brand-border border-brand-border border-y">
        {completedHistory.length > 0 ? (
          completedHistory.map((run) => <TestHistoryRun key={run._id} run={run} />)
        ) : (
          <p className="py-4 text-brand-muted text-sm">
            {testSearch.trim() ? "No tests match this search." : "No Test Lab runs yet."}
          </p>
        )}
      </div>
      {canLoadMore ? (
        <button className="portal-small-btn mt-3 min-h-11" onClick={onLoadMore} type="button">
          Load older tests
        </button>
      ) : null}
    </section>
  );
}

export function ProductionTestLab({
  activeRuns,
  canLoadMore,
  history,
  latestResults,
  note,
  onLoadMore,
  onNoteChange,
  onRun,
  onResume,
  onToggle,
  pending,
  recipes,
  selected,
}: {
  activeRuns: ProductionTestRun[];
  canLoadMore: boolean;
  history: ProductionTestRun[];
  latestResults: ProductionTestResult[] | null;
  note: string;
  onLoadMore: () => void;
  onNoteChange: (value: string) => void;
  onRun: () => void;
  onResume: (runId: ProductionTestRun["_id"]) => void;
  onToggle: (id: ProductionTestRecipe["id"]) => void;
  pending: boolean;
  recipes: ProductionTestRecipe[] | undefined;
  selected: ReadonlySet<ProductionTestRecipe["id"]>;
}) {
  const recipesLoading = recipes === undefined;
  const controlsLocked = pending || activeRuns.length > 0 || recipesLoading;
  return (
    <div aria-busy={pending || recipesLoading} className="space-y-8">
      <ActiveRunRecovery activeRuns={activeRuns} onResume={onResume} pending={pending} />
      <div>
        <h3 className="font-heading font-semibold text-base text-brand-dark">
          Production Test Lab
        </h3>
        <p className="mt-0.5 max-w-3xl text-[length:var(--portal-meta-size)] text-brand-muted">
          Check that the main features are ready, without sending email, creating leads or bookings,
          calling outside services, uploading files or running scheduled jobs.
        </p>
        <RecipeCatalog
          disabled={controlsLocked}
          onToggle={onToggle}
          recipes={recipes}
          selected={selected}
        />
        <label className="mt-4 block text-brand-dark text-sm">
          <span className="font-medium">Test note (optional)</span>
          <textarea
            className="portal-input portal-field mt-1.5 min-h-20! resize-y py-2.5!"
            disabled={controlsLocked}
            onChange={(event) => onNoteChange(event.target.value)}
            placeholder="Add context for this run if someone reviewing the history will need it."
            value={note}
          />
        </label>
        <div className="mt-4 flex justify-end">
          <button
            className="portal-primary-btn min-h-11 disabled:opacity-60"
            disabled={controlsLocked || selected.size === 0}
            onClick={onRun}
            type="button"
          >
            {runButtonLabel(selected.size, pending, recipesLoading)}
          </button>
        </div>
      </div>

      <LatestResults results={latestResults} />

      <TestHistory canLoadMore={canLoadMore} history={history} onLoadMore={onLoadMore} />
    </div>
  );
}

interface OperationalReceipt {
  _id: string;
  controlKey: string;
  createdAt: number;
  disposition: string;
  reason: string;
}

function activitySearchMatches(values: readonly (string | undefined)[], normalizedSearch: string) {
  return values.join(" ").toLocaleLowerCase().includes(normalizedSearch);
}

function OperationalAuditEvents({
  audits,
  canLoadMore,
  controlLabels,
  onLoadMore,
}: {
  audits: OperationalAuditEvent[];
  canLoadMore: boolean;
  controlLabels: ReadonlyMap<string, string>;
  onLoadMore: () => void;
}) {
  const [search, setSearch] = useState("");
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleAudits = audits.filter((event) =>
    activitySearchMatches(
      [
        auditActivityLabel(event.action),
        event.actorName,
        event.commandId,
        event.reason,
        event.targetDeployment,
        event.targetEnvironment,
        event.targetRevision,
        ...event.changes.flatMap((change) => [change.key, controlLabels.get(change.key)]),
        ...(event.initializedControlKeys ?? []).flatMap((key) => [key, controlLabels.get(key)]),
      ],
      normalizedSearch
    )
  );
  return (
    <section>
      <h3 className="font-heading font-semibold text-base text-brand-dark">Activity events</h3>
      <p className="mt-1 text-brand-muted text-sm">
        Lists every change, undo and automatic return.
      </p>
      <PortalSearchField
        label="Search activity events"
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search activity events"
        value={search}
        wrapperClassName="mt-3"
      />
      <div className="mt-2 divide-y divide-brand-border border-brand-border border-y">
        {visibleAudits.length > 0 ? (
          visibleAudits.map((event) => {
            // The server lists the change as it was first made, also for its undo or return.
            const wentBack =
              event.action === "change_set_undone" || event.action === "change_set_restored";
            return (
              <article className="py-3" key={event._id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-brand-dark text-sm">
                      {auditActivityLabel(event.action)}
                    </p>
                    <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
                      {event.actorName} · {formatTimestamp(event.createdAt)}
                    </p>
                  </div>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-brand-muted text-sm">{event.reason}</p>
                {event.changes.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-[length:var(--portal-meta-size)] text-brand-muted">
                    {event.changes.map((change) => (
                      <li key={change.key}>
                        {controlLabels.get(change.key)}:{" "}
                        {stateLabel(wentBack ? change.after.state : change.before.state)} →{" "}
                        {stateLabel(wentBack ? change.before.state : change.after.state)}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {event.initializedControlKeys && event.initializedControlKeys.length > 0 ? (
                  <p className="mt-2 text-[length:var(--portal-meta-size)] text-brand-muted">
                    Prepared:{" "}
                    {event.initializedControlKeys.map((key) => controlLabels.get(key)).join(", ")}.
                  </p>
                ) : null}
                <p className="mt-2 break-all text-[length:var(--portal-meta-size)] text-brand-muted">
                  {targetSummary(event)}
                </p>
                <details className="text-[length:var(--portal-meta-size)]">
                  <summary className="flex min-h-11 cursor-pointer items-center text-brand-muted">
                    Record IDs
                  </summary>
                  <p className="break-all text-brand-muted">
                    Full revision {event.targetRevision} · Event {event._id} · Command{" "}
                    {event.commandId}
                    {event.changeSetId ? ` · Change set ${event.changeSetId}` : ""}
                  </p>
                </details>
              </article>
            );
          })
        ) : (
          <p className="py-4 text-brand-muted text-sm">No activity events match this search.</p>
        )}
      </div>
      {canLoadMore ? (
        <button className="portal-small-btn mt-3 min-h-11" onClick={onLoadMore} type="button">
          Load older activity
        </button>
      ) : null}
    </section>
  );
}

function OperationalChangeHistory({
  canLoadMore,
  changeSets,
  controlLabels,
  onLoadMore,
  onRequestUndo,
}: {
  canLoadMore: boolean;
  changeSets: OperationalChangeSet[];
  controlLabels: ReadonlyMap<string, string>;
  onLoadMore: () => void;
  onRequestUndo: (changeSet: OperationalChangeSet, trigger: HTMLButtonElement) => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleChangeSets = changeSets.filter(
    (changeSet) =>
      (status === "all" || changeSet.status === status) &&
      activitySearchMatches(
        [
          changeSet.appliedByName,
          changeSet.auditEventId,
          changeSet.reason,
          changeSet.status,
          changeSet.targetDeployment,
          changeSet.targetEnvironment,
          changeSet.targetRevision,
          ...changeSet.changes.flatMap((change) => [change.key, controlLabels.get(change.key)]),
        ],
        normalizedSearch
      )
  );
  return (
    <section>
      <h3 className="font-heading font-semibold text-base text-brand-dark">Change history</h3>
      <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_13rem]">
        <PortalSearchField
          label="Search change history"
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search changes"
          value={search}
        />
        <label>
          <span className="sr-only">Filter change history</span>
          <select
            className="portal-input"
            onChange={(event) => setStatus(event.target.value)}
            value={status}
          >
            <option value="all">All activity</option>
            <option value="applied">Applied changes</option>
            <option value="restored">Automatic restorations</option>
            <option value="undone">Undo</option>
            <option value="restoration_failed">Needs attention</option>
          </select>
        </label>
      </div>
      <div className="mt-2 divide-y divide-brand-border border-brand-border border-y">
        {visibleChangeSets.length > 0 ? (
          visibleChangeSets.map((changeSet) => (
            <div className="py-3" key={changeSet._id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-brand-dark text-sm">
                    {changeSetActivityLabel(changeSet.status)} · {changeSet.changeCount}{" "}
                    {changeSet.changeCount === 1 ? "change" : "changes"}
                  </p>
                  <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
                    {changeSet.appliedByName} · {formatTimestamp(changeSet.appliedAt)}
                  </p>
                </div>
                {changeSet.undoAvailable ? (
                  <button
                    className="portal-small-btn min-h-11"
                    onClick={(event) => onRequestUndo(changeSet, event.currentTarget)}
                    type="button"
                  >
                    Undo latest change
                  </button>
                ) : null}
              </div>
              <p className="mt-2 whitespace-pre-wrap text-brand-muted text-sm">
                {changeSet.reason}
              </p>
              {changeSet.resolutionReason ? (
                <p className="mt-1 whitespace-pre-wrap text-brand-muted text-sm">
                  {changeSet.resolvedByName}: {changeSet.resolutionReason}
                </p>
              ) : null}
              <details className="mt-2 text-[length:var(--portal-meta-size)]">
                <summary className="flex min-h-11 cursor-pointer items-center text-brand-muted">
                  Review before and after
                </summary>
                <ul className="mt-1 space-y-1 text-brand-muted">
                  {changeSet.changes.map((change) => (
                    <li key={change.key}>
                      {controlLabels.get(change.key) ?? change.key}:{" "}
                      {stateLabel(change.before.state)} → {stateLabel(change.after.state)}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-brand-muted">
                  {changeSet.targetEnvironment} · {changeSet.targetDeployment} ·{" "}
                  {changeSet.targetRevision}
                </p>
                <p className="mt-1 break-all text-brand-muted">
                  Change set {changeSet._id} · Audit {changeSet.auditEventId}
                  {changeSet.resolutionAuditEventId
                    ? ` · Resolution audit ${changeSet.resolutionAuditEventId}`
                    : ""}
                </p>
                {changeSet.restorationAt ? (
                  <p>Restores at {formatTimestamp(changeSet.restorationAt)}.</p>
                ) : null}
              </details>
            </div>
          ))
        ) : (
          <p className="py-4 text-brand-muted text-sm">
            {normalizedSearch || status !== "all"
              ? "No changes match this view."
              : "No live changes yet."}
          </p>
        )}
      </div>
      {canLoadMore ? (
        <button className="portal-small-btn mt-3 min-h-11" onClick={onLoadMore} type="button">
          Load older changes
        </button>
      ) : null}
    </section>
  );
}

function OperationalEffectHistory({
  canLoadMore,
  controlLabels,
  onLoadMore,
  receipts,
}: {
  canLoadMore: boolean;
  controlLabels: ReadonlyMap<string, string>;
  onLoadMore: () => void;
  receipts: OperationalReceipt[];
}) {
  const [search, setSearch] = useState("");
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleReceipts = receipts.filter((receipt) =>
    activitySearchMatches(
      [
        receipt.controlKey,
        controlLabels.get(receipt.controlKey),
        receipt.disposition,
        receipt.reason,
      ],
      normalizedSearch
    )
  );
  return (
    <section>
      <h3 className="font-heading font-semibold text-base text-brand-dark">What the system did</h3>
      <PortalSearchField
        label="Search what the system did"
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search what the system did"
        value={search}
        wrapperClassName="mt-3"
      />
      <div className="mt-2 divide-y divide-brand-border border-brand-border border-y">
        {visibleReceipts.length > 0 ? (
          visibleReceipts.map((receipt) => (
            <div className="py-3 text-sm" key={receipt._id}>
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-brand-dark">
                  {controlLabels.get(receipt.controlKey) ?? receipt.controlKey}
                </span>
                <span className="text-[length:var(--portal-meta-size)] text-brand-muted">
                  {formatTimestamp(receipt.createdAt)}
                </span>
              </div>
              <p className="mt-1 text-brand-muted">
                {effectDispositionLabel(receipt.disposition)} · {receiptReasonLabel(receipt)}
              </p>
            </div>
          ))
        ) : (
          <p className="py-4 text-brand-muted text-sm">
            {normalizedSearch ? "Nothing matches this search." : "Nothing recorded yet."}
          </p>
        )}
      </div>
      {canLoadMore ? (
        <button className="portal-small-btn mt-3 min-h-11" onClick={onLoadMore} type="button">
          Load older entries
        </button>
      ) : null}
    </section>
  );
}

export function OperationalActivity({
  audits,
  canLoadMoreAudits,
  canLoadMoreChanges,
  canLoadMoreReceipts,
  changeSets,
  controlLabels,
  onLoadMoreAudits,
  onLoadMoreChanges,
  onLoadMoreReceipts,
  onRequestUndo,
  receipts,
}: {
  audits: OperationalAuditEvent[];
  canLoadMoreAudits: boolean;
  canLoadMoreChanges: boolean;
  canLoadMoreReceipts: boolean;
  changeSets: OperationalChangeSet[];
  controlLabels: ReadonlyMap<string, string>;
  onLoadMoreAudits: () => void;
  onLoadMoreChanges: () => void;
  onLoadMoreReceipts: () => void;
  onRequestUndo: (changeSet: OperationalChangeSet, trigger: HTMLButtonElement) => void;
  receipts: OperationalReceipt[];
}) {
  return (
    <div className="space-y-8">
      <OperationalAuditEvents
        audits={audits}
        canLoadMore={canLoadMoreAudits}
        controlLabels={controlLabels}
        onLoadMore={onLoadMoreAudits}
      />
      <div className="grid gap-8 xl:grid-cols-2">
        <OperationalChangeHistory
          canLoadMore={canLoadMoreChanges}
          changeSets={changeSets}
          controlLabels={controlLabels}
          onLoadMore={onLoadMoreChanges}
          onRequestUndo={onRequestUndo}
        />
        <OperationalEffectHistory
          canLoadMore={canLoadMoreReceipts}
          controlLabels={controlLabels}
          onLoadMore={onLoadMoreReceipts}
          receipts={receipts}
        />
      </div>
    </div>
  );
}

export function UndoReviewPanel({
  changeSet,
  controlLabels,
  onCancel,
  onConfirm,
  onReasonChange,
  pending,
  reason,
}: {
  changeSet: OperationalChangeSet;
  controlLabels: ReadonlyMap<RecordedControlKey, string>;
  onCancel: () => void;
  onConfirm: () => void;
  onReasonChange: (value: string) => void;
  pending: boolean;
  reason: string;
}) {
  return (
    <section aria-busy={pending} className={REVIEW_CLASS} ref={showOnOpen}>
      <h3 className="font-heading font-semibold text-base text-brand-dark">Review undo</h3>
      <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
        {changeSet.changes.length === 1
          ? "The feature below goes back to what it was before this change."
          : "The features below go back to what they were before this change."}{" "}
        Only the latest change can be undone, and only once.
      </p>
      <ul className="mt-3 space-y-1 border-brand-border border-y py-2.5 text-sm">
        {changeSet.changes.map((change) => (
          <li key={change.key}>
            {controlLabels.get(change.key) ?? change.key}: {stateLabel(change.after.state)} →{" "}
            {stateLabel(change.before.state)}
          </li>
        ))}
      </ul>
      <p className="mt-3 break-all text-[length:var(--portal-meta-size)] text-brand-muted">
        Apply to {changeSet.targetEnvironment} · {changeSet.targetDeployment} ·{" "}
        {changeSet.targetRevision}
      </p>
      <SavingFields saving={pending}>
        <label className="mt-4 block text-brand-dark text-sm">
          <span className="font-medium">Why are you undoing this change?</span>
          <textarea
            className="portal-input portal-field mt-1.5 min-h-24! resize-y py-2.5!"
            onChange={(event) => onReasonChange(event.target.value)}
            placeholder="Required for the activity history"
            value={reason}
          />
        </label>
      </SavingFields>
      <div className="mt-4 flex justify-end gap-2">
        <button
          className="portal-outline-btn min-h-11"
          disabled={pending}
          onClick={onCancel}
          type="button"
        >
          Cancel
        </button>
        <button
          className="portal-primary-btn min-h-11 disabled:opacity-60"
          disabled={pending || reason.trim().length === 0}
          onClick={onConfirm}
          type="button"
        >
          {pending ? "Undoing…" : "Undo this change now"}
        </button>
      </div>
    </section>
  );
}
