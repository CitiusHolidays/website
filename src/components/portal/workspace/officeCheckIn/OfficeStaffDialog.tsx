"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { Check, Loader2, Search } from "lucide-react";
import { type ChangeEvent, useId, useRef, useState } from "react";
import { useSaveAgain } from "@/components/portal/operations/panels/useSaveAgain";
import { PanelHead } from "@/components/portal/PortalPanel";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { SavingFields } from "@/components/portal/SavingFields";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import { useAnswerInView } from "@/components/portal/useAnswerInView";
import { useClashMutation } from "@/components/portal/useClashMutation";
import { ControlledDialogClose } from "@/components/ui/application-dialog";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { DialogBody, DialogFooter, FIELD_HINT, OfficeDialog } from "./OfficeCheckInParts";
import type { OfficeCheckInOverview, OverviewOffice } from "./officeCheckInTypes";

type StaffMember = OfficeCheckInOverview["staff"][number];
type StaffId = Id<"staffUsers">;
type SaveResult = { error: string; kind: "failed" } | { kind: "done" } | { kind: "saving" };

/** What this person ticked or unticked, and the office they saw for that person then. */
interface Press {
  isHere: boolean;
  seen: Id<"offices"> | null;
}
interface Change {
  member: StaffMember;
  officeId: Id<"offices"> | null;
  seen: Press["seen"];
}

function pluralPeople(count: number) {
  return count === 1 ? "1 person" : `${count} people`;
}

/**
 * The people whose tick differs from their current office, in list order. Only those this person pressed:
 * a colleague can move somebody else meanwhile, and that is theirs to say.
 */
function staffChanges(
  staff: readonly StaffMember[],
  officeId: Id<"offices">,
  pressed: ReadonlyMap<StaffId, Press>
): Change[] {
  return staff.flatMap((member) => {
    const press = pressed.get(member.id);
    if (!press || press.isHere === (member.officeId === officeId)) {
      return [];
    }
    return [{ member, officeId: press.isHere ? officeId : null, seen: press.seen }];
  });
}

function ResultMark({ result }: { result: SaveResult | undefined }) {
  if (!result) {
    return null;
  }
  if (result.kind === "saving") {
    return (
      <span className="flex items-center gap-1 text-[length:var(--portal-meta-size)] text-brand-muted">
        <Loader2 aria-hidden="true" className="size-3.5 animate-spin" />
        Saving…
      </span>
    );
  }
  if (result.kind === "done") {
    return (
      <span className="flex items-center gap-1 text-[length:var(--portal-meta-size)] text-portal-success">
        <Check aria-hidden="true" className="size-3.5" />
        Saved
      </span>
    );
  }
  return (
    <span className="block text-[length:var(--portal-meta-size)] text-portal-danger" role="alert">
      Not saved: {result.error}
    </span>
  );
}

function StaffRow({
  checked,
  member,
  officeNames,
  onToggle,
  result,
  thisOfficeId,
}: {
  checked: boolean;
  member: StaffMember;
  officeNames: ReadonlyMap<string, string>;
  onToggle: (id: StaffId, checked: boolean) => void;
  result: SaveResult | undefined;
  thisOfficeId: Id<"offices">;
}) {
  const id = useId();
  const toggle = (event: ChangeEvent<HTMLInputElement>) =>
    onToggle(member.id, event.currentTarget.checked);
  const elsewhere =
    member.officeId && member.officeId !== thisOfficeId
      ? `Now at ${officeNames.get(member.officeId) ?? "another office"}`
      : null;
  const subline = elsewhere ?? (member.officeId ? null : "No office");
  return (
    <li>
      <label
        className="flex min-h-12 cursor-pointer items-center gap-3 px-1 py-1.5 hover:bg-brand-light"
        htmlFor={id}
      >
        <input
          aria-describedby={subline ? `${id}-office` : undefined}
          checked={checked}
          className="size-4 shrink-0 accent-citius-blue"
          id={id}
          onChange={toggle}
          type="checkbox"
        />
        <span className="min-w-0 flex-1">
          <span className="block break-words text-brand-dark text-sm">{member.name}</span>
          {subline ? (
            <span
              className="block text-[length:var(--portal-meta-size)] text-brand-muted"
              id={`${id}-office`}
            >
              {subline}
            </span>
          ) : null}
          <ResultMark result={result} />
        </span>
      </label>
    </li>
  );
}

function StaffChecklist({
  office,
  offices,
  onBusyChange,
  onDone,
  staff,
}: {
  office: OverviewOffice;
  offices: OfficeCheckInOverview["offices"];
  onBusyChange: (busy: boolean) => void;
  onDone: () => void;
  staff: readonly StaffMember[];
}) {
  const toast = usePortalToast();
  const assign = useSaveAgain(
    useClashMutation(api.crm.officeCheckInAdmin.assignStaffOffice),
    ({ staffId }) => staffId
  );
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [pressed, setPressed] = useState<ReadonlyMap<StaffId, Press>>(new Map());
  const ticked = new Set(
    staff.flatMap(({ id, officeId }) =>
      (pressed.get(id)?.isHere ?? officeId === office.id) ? [id] : []
    )
  );
  const [results, setResults] = useState<ReadonlyMap<StaffId, SaveResult>>(new Map());
  const [saving, setSaving] = useState(false);
  const officeNames = new Map<string, string>(offices.map((entry) => [entry.id, entry.name]));

  // Someone already saved is no longer pending, even before the live list catches up.
  const pending = staffChanges(staff, office.id, pressed).filter(
    (change) => results.get(change.member.id)?.kind !== "done"
  );
  useReportUnsavedChanges(pending.length > 0);
  const adding = pending.filter((change) => change.officeId !== null).length;
  const removing = pending.length - adding;
  const failed = [...results.values()].filter((result) => result.kind === "failed").length;
  const summary =
    [
      adding ? `${pluralPeople(adding)} to add` : "",
      removing ? `${pluralPeople(removing)} to remove` : "",
      failed > 0 && !saving ? `${pluralPeople(failed)} not saved, save again to retry` : "",
    ]
      .filter(Boolean)
      .join(" · ") || "No changes yet.";
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? staff.filter((member) => member.name.toLowerCase().includes(needle))
    : staff;

  const toggle = (id: StaffId, checked: boolean) => {
    const officeId = staff.find((member) => member.id === id)?.officeId ?? null;
    setPressed((current) =>
      new Map(current).set(id, { isHere: checked, seen: current.get(id)?.seen ?? officeId })
    );
    setResults((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  };
  const partRef = useRef<HTMLDivElement>(null);
  const answerInView = useAnswerInView();
  const setResult = (id: StaffId, result: SaveResult) =>
    setResults((current) => new Map(current).set(id, result));

  // One person per call, one after another, so each row shows its own outcome
  // and a failure doesn't stop the rest.
  const save = async () => {
    if (saving || pending.length === 0) {
      return;
    }
    setSaving(true);
    onBusyChange(true);
    let failures = 0;
    for (const { member, officeId, seen } of pending) {
      const staffId = member.id;
      setResult(staffId, { kind: "saving" });
      const reason = officeId
        ? `Assigned to ${office.name} in office setup`
        : `Removed from ${office.name} in office setup`;
      try {
        // biome-ignore lint/performance/noAwaitInLoops: sequential on purpose; see above.
        await assign({ officeId, reason, seen: { officeId: seen }, staffId });
        setResult(staffId, { kind: "done" });
      } catch (error) {
        failures += 1;
        setResult(staffId, {
          error: formatConvexError(error, "Try again."),
          kind: "failed",
        });
      }
    }
    setSaving(false);
    onBusyChange(false);
    if (failures === 0) {
      toast.success(`Staff updated for ${office.name}.`);
      onDone();
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" ref={partRef}>
      <PanelHead title={`Staff at ${office.name}`} />
      <DialogBody>
        <p className="text-brand-muted text-sm">
          Tick everyone who checks in at this office. Ticking someone from another office moves them
          here.
        </p>
        <div className="relative mt-4">
          <label className="sr-only" htmlFor={searchId}>
            Search staff
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-brand-muted"
          />
          <input
            autoComplete="off"
            className="portal-input ps-9! text-base sm:text-sm"
            id={searchId}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search by name"
            type="search"
            value={query}
          />
        </div>
        <p className={`${FIELD_HINT} mt-2 tabular-nums`}>
          {ticked.size} ticked · {staff.length} active staff
        </p>
        {visible.length === 0 ? (
          <p className="mt-3 text-brand-muted text-sm">No one matches “{query.trim()}”.</p>
        ) : (
          <SavingFields saving={saving}>
            <ul
              aria-label="Active staff"
              className="mt-2 divide-y divide-brand-border border-brand-border border-y"
            >
              {visible.map((member) => (
                <StaffRow
                  checked={ticked.has(member.id)}
                  key={member.id}
                  member={member}
                  officeNames={officeNames}
                  onToggle={toggle}
                  result={results.get(member.id)}
                  thisOfficeId={office.id}
                />
              ))}
            </ul>
          </SavingFields>
        )}
      </DialogBody>
      <div className="border-brand-border border-t px-4 pt-3 sm:px-6" role="status">
        <p className="text-brand-dark text-sm tabular-nums">{summary}</p>
        {removing > 0 ? (
          <p className={`${FIELD_HINT} mt-0.5`}>
            People you remove have no office and can't clock in until they're assigned again.
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <ControlledDialogClose className="portal-outline-btn" disabled={saving} type="button">
          {results.size > 0 && !saving ? "Close" : "Cancel"}
        </ControlledDialogClose>
        <button
          aria-busy={saving || undefined}
          className="portal-primary-btn"
          disabled={saving}
          onClick={() => partRef.current && answerInView(partRef.current, save)}
          type="button"
        >
          <SteadyLabel label="Save changes" saving={saving} />
        </button>
      </DialogFooter>
    </div>
  );
}

/** Searchable checklist of active staff for one office. Saves one person per call. */
export function OfficeStaffDialog({
  office,
  onClose,
  overview,
}: {
  office: OverviewOffice | null;
  onClose: () => void;
  overview: OfficeCheckInOverview;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <OfficeDialog busy={busy} onClose={onClose} open={Boolean(office)}>
      {office ? (
        <StaffChecklist
          key={office.id}
          office={office}
          offices={overview.offices}
          onBusyChange={setBusy}
          onDone={onClose}
          staff={overview.staff}
        />
      ) : null}
    </OfficeDialog>
  );
}
