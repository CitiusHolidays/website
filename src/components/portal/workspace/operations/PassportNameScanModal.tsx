"use client";

import { api } from "@convex/_generated/api";
import { type UseQueryResult, useMutation, useQuery_experimental } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Loader2 } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { PortalForm } from "@/components/portal/PortalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import { ControlledDialog, ControlledDialogTitle } from "@/components/ui/application-dialog";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { Badge } from "../portalWorkspaceListUi";
import {
  type ApplyItem,
  type ApplyOutcome,
  appliedSummary,
  applyItems,
  applyRefusalMessage,
  CONNECTION_MESSAGES,
  confirmableRefusals,
  confirmationMessage,
  detailsOutcomeMessage,
  detailsReadLines,
  driveFileUrl,
  effectiveReviewRow,
  fileFailureMessage,
  mergeApplyResults,
  passportLabel,
  planApplyBatches,
  runFailureMessage,
  SCAN_STALL_MS,
  type ScanConnectionState,
  type ScanResultRow,
  type ScanReviewDraft,
  type ScanReviewDraftPatch,
  sourceLabel,
  updateDraft,
  warningMessage,
  withConfirmation,
} from "./passportNameScanPresentation";

/**
 * Passport Name Scan (ADR 0021): staff point a scan at the Drive folder holding one Job Card's
 * passport scans, then confirm the names it read. Nothing reaches a traveller until staff tick a
 * row and press Apply; the server re-checks every row. The other details are read too. This window
 * says which, never their values: those are compared with the scan in the passport check.
 */

export interface PassportNameScanJobCard {
  id: string;
  label: string;
}

interface ScanTraveller {
  fullName: string;
  id: string;
}

const INPUT_CLASS =
  "w-full rounded-md border border-brand-border p-2 text-sm focus:outline-none focus:ring-1 focus:ring-citius-blue";
const LABEL_CLASS = "mb-1 block font-medium text-brand-dark text-xs";
const ERROR_CLASS = "rounded-md border border-red-100 bg-red-50 p-3 text-red-600 text-sm";
const PRIMARY_BUTTON =
  "portal-small-btn inline-flex items-center gap-1 bg-citius-blue text-white hover:bg-citius-blue/90";
const SECONDARY_BUTTON =
  "portal-small-btn border-brand-border bg-brand-light text-brand-dark hover:bg-brand-light/70";

function FolderForm({
  bound,
  folder,
  onFolderChange,
  onSubmit,
  starting,
}: {
  bound: { canRebind: boolean; folderId: string } | null;
  folder: string;
  onFolderChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  starting: boolean;
}) {
  return (
    <PortalForm className="space-y-2" onSubmit={onSubmit}>
      <label className={LABEL_CLASS} htmlFor="passport-name-scan-folder">
        Google Drive folder link or ID
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          aria-describedby="passport-name-scan-folder-help"
          className={INPUT_CLASS}
          id="passport-name-scan-folder"
          onChange={(event) => onFolderChange(event.target.value)}
          placeholder="https://drive.google.com/drive/folders/…"
          value={folder}
        />
        <Button className={PRIMARY_BUTTON} disabled={starting || !folder.trim()} type="submit">
          {starting ? (
            <Loader2 aria-hidden="true" className="size-3 motion-safe:animate-spin" />
          ) : null}
          Read passports
        </Button>
      </div>
      <p className="text-brand-muted text-xs" id="passport-name-scan-folder-help">
        Share the folder with the CRM Google account first. Up to 300 files in the folder itself are
        read; subfolders are skipped.
      </p>
      {bound ? (
        <p className="text-brand-muted text-xs">
          This Job Card is linked to the folder shown.
          {bound.canRebind
            ? " Scanning a different folder moves the link to it."
            : " Only an Admin or Operations Head can move it to a different folder."}
        </p>
      ) : null}
    </PortalForm>
  );
}

function ScanProgress({ processed, total }: { processed: number; total: number }) {
  const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
  return (
    <div className="space-y-2">
      <p className="text-brand-dark text-sm">
        {total > 0 ? `Reading passport ${processed} of ${total}…` : "Listing the folder…"}
      </p>
      <div
        aria-label="Passport scan progress"
        aria-valuemax={total || 1}
        aria-valuemin={0}
        aria-valuenow={processed}
        className="h-2 w-full overflow-hidden rounded-full bg-brand-light"
        role="progressbar"
      >
        <div
          className="h-full bg-citius-blue motion-safe:transition-[width] motion-safe:duration-300"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="text-brand-muted text-xs">
        You can close this window; the scan keeps going and the results wait here.
      </p>
    </div>
  );
}

/** The row's generated label, linked to the file in Drive for staff the folder is shared with. */
function FileCell({ label, row }: { label: string; row: ScanResultRow }) {
  return (
    <a
      className="text-citius-blue underline hover:text-citius-blue/80"
      href={driveFileUrl(row.driveFileId)}
      rel="noopener noreferrer"
      target="_blank"
    >
      {label}
      <span className="sr-only"> (opens in Google Drive)</span>
    </a>
  );
}

function PreviouslyApplied({
  row,
  travellers,
}: {
  row: ScanResultRow;
  travellers: ScanTraveller[];
}) {
  if (!row.previouslyAppliedTravellerId || row.reviewStatus === "applied") {
    return null;
  }
  const traveller = travellers.find((entry) => entry.id === row.previouslyAppliedTravellerId);
  return (
    <p className="text-brand-muted">
      Applied to {traveller?.fullName ?? "a traveller"} before this file was read again.
    </p>
  );
}

/** Which of the other details were read, and what is in doubt. Never a value. */
function DetailsCell({ row }: { row: ScanResultRow }) {
  const [count, ...rest] = detailsReadLines(row);
  return (
    <td className="space-y-1 p-2 text-brand-muted text-xs">
      <p className="text-brand-dark">{count}</p>
      {rest.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </td>
  );
}

interface ReviewRowProps {
  draft: ScanReviewDraft | undefined;
  onDismiss: (resultId: string) => void;
  onDraftChange: (row: ScanResultRow, patch: ScanReviewDraftPatch) => void;
  /** What the last Apply answered for this row. */
  outcome: ApplyOutcome | undefined;
  row: ScanResultRow;
  total: number;
  travellers: ScanTraveller[];
}

/** Where the row stands: what was applied, what to check first, and why an Apply was refused. */
function StateCell({
  effective,
  onDismiss,
  outcome,
  row,
  travellers,
}: Pick<ReviewRowProps, "onDismiss" | "outcome" | "row" | "travellers"> & {
  effective: ReturnType<typeof effectiveReviewRow>;
}) {
  const applied = row.reviewStatus === "applied";
  const dismissed = row.reviewStatus === "dismissed";
  const editable = effective.selectable;
  const refusal = outcome?.outcome === "refused" ? applyRefusalMessage(outcome.reason) : "";
  const detailsOutcome = applied && outcome ? detailsOutcomeMessage(outcome) : "";
  return (
    <td className="space-y-1 p-2 text-xs">
      {applied ? <Badge label="Applied" tone="green" /> : null}
      {detailsOutcome ? <p className="text-brand-dark">{detailsOutcome}</p> : null}
      {dismissed ? <Badge label="Dismissed" tone="gray" /> : null}
      <PreviouslyApplied row={row} travellers={travellers} />
      {editable && effective.incomplete ? (
        <p className="text-orange-700">Check this name before ticking it.</p>
      ) : null}
      {row.warnings.map((warning) => (
        <p className="text-orange-700" key={warning}>
          {warningMessage(warning)}
        </p>
      ))}
      {refusal ? (
        <p className="text-red-600" role="alert">
          {refusal}
        </p>
      ) : null}
      {editable ? (
        <button
          className="text-brand-muted underline hover:text-brand-dark"
          onClick={() => onDismiss(row.id)}
          type="button"
        >
          Dismiss
        </button>
      ) : null}
    </td>
  );
}

function ReviewRow({
  draft,
  onDismiss,
  onDraftChange,
  outcome,
  row,
  total,
  travellers,
}: ReviewRowProps) {
  const effective = effectiveReviewRow(row, draft);
  const fileName = passportLabel(row, total);
  if (row.ocrStatus === "queued") {
    return (
      <tr className="border-brand-border border-t align-top">
        <td className="p-2" />
        <td className="p-2 text-brand-dark">
          <FileCell label={fileName} row={row} />
        </td>
        <td className="p-2 text-brand-muted" colSpan={5}>
          Waiting to be read
        </td>
      </tr>
    );
  }
  if (row.ocrStatus === "failed") {
    return (
      <tr className="border-brand-border border-t align-top">
        <td className="p-2" />
        <td className="p-2 text-brand-dark">
          <FileCell label={fileName} row={row} />
        </td>
        <td className="p-2 text-red-600" colSpan={5}>
          {fileFailureMessage(row.failureCode)}
        </td>
      </tr>
    );
  }
  const editable = effective.selectable;
  const set = (patch: ScanReviewDraftPatch) => onDraftChange(row, patch);
  return (
    <tr className="border-brand-border border-t align-top">
      <td className="p-2">
        <input
          aria-label={`Apply what was read from ${fileName}`}
          checked={effective.selected}
          className="mt-2 size-4"
          disabled={!(editable && effective.travellerId)}
          onChange={(event) => set({ selected: event.target.checked })}
          type="checkbox"
        />
      </td>
      <td className="p-2 text-brand-dark">
        <FileCell label={fileName} row={row} />
        {row.source ? (
          <div className="mt-1">
            <Badge
              label={sourceLabel(row.source)}
              tone={row.source === "visual" ? "orange" : "blue"}
            />
          </div>
        ) : null}
      </td>
      <td className="p-2">
        <input
          aria-label={`Surname from ${fileName}`}
          className={INPUT_CLASS}
          disabled={!editable}
          onChange={(event) => set({ surname: event.target.value })}
          value={effective.surname}
        />
      </td>
      <td className="p-2">
        <input
          aria-label={`Given names from ${fileName}`}
          className={INPUT_CLASS}
          disabled={!editable}
          onChange={(event) => set({ givenNames: event.target.value })}
          value={effective.givenNames}
        />
      </td>
      <td className="p-2">
        <select
          aria-label={`Traveller for ${fileName}`}
          className={INPUT_CLASS}
          disabled={!editable}
          onChange={(event) =>
            set({ selected: Boolean(event.target.value), travellerId: event.target.value })
          }
          value={effective.travellerId}
        >
          <option value="">Choose a traveller</option>
          {travellers.map((traveller) => (
            <option key={traveller.id} value={traveller.id}>
              {traveller.fullName}
            </option>
          ))}
        </select>
        {row.suggestedTravellerId && effective.travellerId === row.suggestedTravellerId ? (
          <p className="mt-1 text-brand-muted text-xs">Suggested match</p>
        ) : null}
      </td>
      <DetailsCell row={row} />
      <StateCell
        effective={effective}
        onDismiss={onDismiss}
        outcome={outcome}
        row={row}
        travellers={travellers}
      />
    </tr>
  );
}

function ReviewTable({
  drafts,
  onDismiss,
  onDraftChange,
  outcomes,
  results,
  travellers,
}: {
  drafts: Record<string, ScanReviewDraft | undefined>;
  onDismiss: (resultId: string) => void;
  onDraftChange: (row: ScanResultRow, patch: ScanReviewDraftPatch) => void;
  outcomes: Record<string, ApplyOutcome | undefined>;
  results: ScanResultRow[];
  travellers: ScanTraveller[];
}) {
  return (
    <div className="max-h-[50vh] overflow-auto rounded-lg border border-brand-border">
      <table className="w-full min-w-[72rem] text-left text-sm">
        <caption className="sr-only">Passports read from the Drive folder</caption>
        <thead className="bg-brand-light text-brand-muted text-xs">
          <tr>
            <th className="p-2" scope="col">
              <span className="sr-only">Apply</span>
            </th>
            <th className="p-2" scope="col">
              File
            </th>
            <th className="min-w-[12rem] p-2" scope="col">
              Surname
            </th>
            <th className="min-w-[13rem] p-2" scope="col">
              Given names
            </th>
            <th className="min-w-[14rem] p-2" scope="col">
              Traveller
            </th>
            <th className="p-2" scope="col">
              Other details
            </th>
            <th className="p-2" scope="col">
              Notes
            </th>
          </tr>
        </thead>
        <tbody>
          {results.map((row) => (
            <ReviewRow
              draft={drafts[row.id]}
              key={row.id}
              onDismiss={onDismiss}
              onDraftChange={onDraftChange}
              outcome={outcomes[row.id]}
              row={row}
              total={results.length}
              travellers={travellers}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface ScanRunSummary {
  cleanupPending: number;
  failureCode?: string;
  heartbeatAt: number;
  id: string;
  moreThanCap: boolean;
  namedFiles: number;
  omittedFiles: number;
  processedFiles: number;
  stalled: boolean;
  status: "completed" | "failed" | "listing" | "scanning";
  totalFiles: number;
}

type ScanToast = ReturnType<typeof usePortalToast>;

function announceApplyOutcomes(toast: ScanToast, outcomes: ApplyOutcome[]) {
  const refusedCount = outcomes.filter((outcome) => outcome.outcome === "refused").length;
  const applied = appliedSummary(outcomes);
  if (applied) {
    toast.success(applied);
  }
  if (refusedCount > 0) {
    toast.error(
      `${refusedCount} ${refusedCount === 1 ? "name was" : "names were"} not applied. See the notes in the table.`
    );
  }
}

function ScanHeader({ onClose }: { onClose: () => void }) {
  return (
    <>
      <div className="flex items-center justify-between border-brand-border border-b pb-3">
        <ControlledDialogTitle className="font-heading font-semibold text-citius-blue text-lg">
          Read passports from Google Drive
        </ControlledDialogTitle>
        <button className="text-brand-muted hover:text-brand-dark" onClick={onClose} type="button">
          Close
        </button>
      </div>
      <p className="text-brand-muted text-sm">
        Reads the name and the other details of each passport, and keeps the details encrypted.
        Applying a name also saves that passport's details as Not checked, until someone compares
        them with the scan. Check every name before applying it.
      </p>
    </>
  );
}

function JobCardPicker({
  jobCards,
  onChange,
  value,
}: {
  jobCards: PassportNameScanJobCard[];
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <div>
      <label className={LABEL_CLASS} htmlFor="passport-name-scan-job-card">
        Job Card
      </label>
      <select
        className={INPUT_CLASS}
        id="passport-name-scan-job-card"
        onChange={(event) => onChange(event.target.value)}
        value={value}
      >
        <option value="">Choose a Job Card</option>
        {jobCards.map((jobCard) => (
          <option key={jobCard.id} value={jobCard.id}>
            {jobCard.label}
          </option>
        ))}
      </select>
      {jobCards.length === 0 ? (
        <p className="mt-1 text-brand-muted text-xs" role="status">
          No Job Cards are in the passport list on screen. Clear the search or filters so the
          travellers of the Job Card to scan are listed, then open this again.
        </p>
      ) : null}
    </div>
  );
}

function ScanNotices({
  connection,
  loading,
  run,
}: {
  connection: ScanConnectionState | undefined;
  loading: boolean;
  run: ScanRunSummary | undefined;
}) {
  return (
    <>
      {loading ? (
        <Loader2
          aria-label="Loading"
          className="size-4 text-brand-muted motion-safe:animate-spin"
        />
      ) : null}
      {connection && connection !== "connected" ? (
        <p className={ERROR_CLASS} role="alert">
          {CONNECTION_MESSAGES[connection]}
        </p>
      ) : null}
      {run?.status === "failed" ? (
        <p className={ERROR_CLASS} role="alert">
          {runFailureMessage(run.failureCode)}
        </p>
      ) : null}
    </>
  );
}

function capNotice(run: ScanRunSummary) {
  if (run.omittedFiles > 0) {
    return ` ${run.omittedFiles} more ${run.omittedFiles === 1 ? "file was" : "files were"} not read because a scan records at most 300. Split the folder and scan the rest.`;
  }
  return run.moreThanCap
    ? " The folder holds more than 300 files; only the first 300 were read. Split the folder and scan the rest."
    : "";
}

function StalledScan({ onRestarted, run }: { onRestarted: () => void; run: ScanRunSummary }) {
  const restartScan = useMutation(api.crm.passportNameScans.restartScan);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState("");
  const handleRestart = async () => {
    setRestarting(true);
    setError("");
    try {
      await restartScan({ runId: run.id });
      onRestarted();
    } catch (err) {
      setError(formatConvexError(err, "Unable to restart the scan. Try again."));
    }
    setRestarting(false);
  };
  return (
    <div className="space-y-2 rounded-md border border-orange-100 bg-orange-50 p-3 text-sm">
      <p className="text-orange-700">
        This scan has made no progress for several minutes. Restart it to read the remaining files.
      </p>
      <Button
        className={SECONDARY_BUTTON}
        disabled={restarting}
        onClick={handleRestart}
        type="button"
      >
        Restart scan
      </Button>
      {error ? (
        <p className="text-red-600" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Whether a running scan has gone without progress past the stall threshold. The query's own flag
 * only changes when the run changes, so a timer re-checks at the threshold; the server re-checks
 * before any restart.
 */
function useStalled(run: ScanRunSummary | undefined, running: boolean) {
  const heartbeatAt = running ? run?.heartbeatAt : undefined;
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  useEffect(() => {
    if (heartbeatAt === undefined) {
      return;
    }
    const wait = heartbeatAt + SCAN_STALL_MS - Date.now();
    // Already past the threshold (the heartbeat was old when it arrived): re-check at once.
    const timer = setTimeout(() => setCheckedAt(Date.now()), wait < 0 ? 0 : wait + 1000);
    return () => clearTimeout(timer);
  }, [heartbeatAt]);
  if (heartbeatAt === undefined) {
    return false;
  }
  return Boolean(run?.stalled) || checkedAt - heartbeatAt > SCAN_STALL_MS;
}

function ScanSummary({
  onRestarted,
  run,
}: {
  onRestarted: () => void;
  run: ScanRunSummary | undefined;
}) {
  const running = run?.status === "listing" || run?.status === "scanning";
  const stalled = useStalled(run, running);
  return (
    <div aria-live="polite" className="space-y-2">
      {running ? <ScanProgress processed={run.processedFiles} total={run.totalFiles} /> : null}
      {running && stalled ? <StalledScan onRestarted={onRestarted} run={run} /> : null}
      {run?.status === "completed" ? (
        <p className="text-brand-dark text-sm">
          Read {run.namedFiles} of {run.totalFiles} files.
          {capNotice(run)}
        </p>
      ) : null}
      {run && !running && run.cleanupPending > 0 ? (
        <p className="text-brand-muted text-xs" role="status">
          Temporary copy cleanup pending: {run.cleanupPending}{" "}
          {run.cleanupPending === 1 ? "copy" : "copies"} in the CRM Google account could not be
          deleted yet. The CRM retries automatically; what was read is not affected.
        </p>
      ) : null}
    </div>
  );
}

function ScanFooter({
  applying,
  count,
  onApply,
  onRescan,
}: {
  applying: boolean;
  count: number;
  onApply: () => void;
  onRescan: (() => void) | null;
}) {
  return (
    <div className="flex flex-wrap justify-end gap-2 border-brand-border border-t pt-3">
      {onRescan ? (
        <Button className={SECONDARY_BUTTON} onClick={onRescan} type="button">
          Scan a folder again
        </Button>
      ) : null}
      <Button
        className={PRIMARY_BUTTON}
        disabled={applying || count === 0}
        onClick={onApply}
        type="button"
      >
        {applying ? (
          <Loader2 aria-hidden="true" className="size-3 motion-safe:animate-spin" />
        ) : null}
        Apply names and details{count > 0 ? ` (${count})` : ""}
      </Button>
    </div>
  );
}

function FolderStarter({
  bound,
  folder,
  jobCardId,
  onFolderChange,
  onStarted,
}: {
  bound: { canRebind: boolean; folderId: string } | null;
  folder: string;
  jobCardId: string;
  onFolderChange: (value: string) => void;
  onStarted: () => void;
}) {
  const startScan = useMutation(api.crm.passportNameScans.startScan);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const handleStart = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStarting(true);
    setError("");
    try {
      await startScan({ folder: folder.trim(), jobCardId });
      onStarted();
    } catch (err) {
      setError(formatConvexError(err, "Unable to start the scan. Try again."));
    }
    setStarting(false);
  };
  return (
    <>
      <FolderForm
        bound={bound}
        folder={folder}
        onFolderChange={onFolderChange}
        onSubmit={handleStart}
        starting={starting}
      />
      {error ? (
        <p className={ERROR_CLASS} role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

type LatestScan = NonNullable<FunctionReturnType<typeof api.crm.passportNameScans.getLatestScan>>;

/** Refusals staff can confirm: naming a traveller another row named, and clearing a name. */
const CONFIRMABLE_REASONS = 2;

function ScanReview({
  onRescan,
  running,
  scan,
}: {
  onRescan: (() => void) | null;
  running: boolean;
  scan: LatestScan;
}) {
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const applyNames = useMutation(api.crm.passportNameScans.applyNames);
  const dismissResult = useMutation(api.crm.passportNameScans.dismissResult);
  const [applying, setApplying] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, ScanReviewDraft | undefined>>({});
  const [answers, setAnswers] = useState<Record<string, ApplyOutcome | undefined>>({});

  const results: ScanResultRow[] = scan.results;
  const items = applyItems(results, drafts);
  // Edits are kept against the revision staff saw; a re-read row starts its review again.
  const handleDraftChange = (row: ScanResultRow, patch: ScanReviewDraftPatch) =>
    setDrafts((current) => ({ ...current, [row.id]: updateDraft(row, current[row.id], patch) }));
  const handleDismiss = async (resultId: string) => {
    try {
      await dismissResult({ resultId });
    } catch (err) {
      toast.error(formatConvexError(err, "Unable to dismiss this row."));
    }
  };
  // Bounded requests sent together; each row keeps its own outcome even if a request fails.
  const sendApply = async (toSend: ApplyItem[]) => {
    const { batches, localRefusals } = planApplyBatches(toSend);
    const settled = await Promise.allSettled(
      batches.map((batch) => applyNames({ items: batch, runId: scan.run.id }))
    );
    const outcomes = [...localRefusals, ...mergeApplyResults(batches, settled)];
    setAnswers((current) => ({
      ...current,
      ...Object.fromEntries(outcomes.map((outcome) => [outcome.resultId, outcome])),
    }));
    announceApplyOutcomes(toast, outcomes);
    return outcomes;
  };
  // Each refusal staff can confirm (naming a traveller again, clearing a name) is asked once; a
  // row refused for the other reason after the first answer is asked again in the same Apply.
  const confirmAndResend = async (
    outcomes: ApplyOutcome[],
    sent: Record<string, ScanReviewDraft | undefined>,
    asksLeft: number
  ) => {
    const confirmable = confirmableRefusals(outcomes);
    if (confirmable.length === 0 || asksLeft === 0) {
      return;
    }
    const patches = new Map(confirmable.map((entry) => [entry.resultId, entry.patch]));
    const confirmed: Record<string, ScanReviewDraft | undefined> = {};
    // A confirmation covers the values staff sent, at this revision, and no others.
    for (const row of results) {
      const patch = patches.get(row.id);
      if (patch) {
        confirmed[row.id] = withConfirmation(row, sent[row.id], patch);
      }
    }
    const resend = { ...sent, ...confirmed };
    let resent: ApplyOutcome[] = [];
    const accepted = await confirm({
      confirmLabel: "Apply anyway",
      message: confirmationMessage(confirmable),
      onConfirm: async () => {
        // Only the confirmed rows change; edits made to other rows meanwhile are kept.
        setDrafts((current) => ({ ...current, ...confirmed }));
        resent = await sendApply(
          applyItems(
            results.filter((row) => patches.has(row.id)),
            resend
          )
        );
      },
      title: "Apply these names?",
    });
    if (accepted) {
      await confirmAndResend(resent, resend, asksLeft - 1);
    }
  };
  const handleApply = async () => {
    if (items.length === 0) {
      return;
    }
    setApplying(true);
    const outcomes = await sendApply(items);
    setApplying(false);
    await confirmAndResend(outcomes, drafts, CONFIRMABLE_REASONS);
  };

  return (
    <>
      {results.length > 0 ? (
        <ReviewTable
          drafts={drafts}
          onDismiss={handleDismiss}
          onDraftChange={handleDraftChange}
          outcomes={answers}
          results={results}
          travellers={scan.travellers}
        />
      ) : null}
      {running ? null : (
        <ScanFooter
          applying={applying}
          count={items.length}
          onApply={handleApply}
          onRescan={onRescan}
        />
      )}
    </>
  );
}

const SCAN_ACCESS_REFUSED =
  "You cannot read passports for this Job Card. It needs passport upload access to the Job Card; ask an Operations Head if you should have it.";
const SCAN_LOAD_FAILED =
  "The scan for this Job Card could not be loaded. Close this and try again.";

/**
 * The server's refusal of a scan query (access removed, or never held), as a message shown in
 * the modal instead of an error thrown into the page.
 */
function scanQueryRefusal(...states: UseQueryResult<unknown>[]) {
  const failed = states.find((state) => state.status === "error");
  if (failed?.status !== "error") {
    return null;
  }
  return failed.error.message.includes("FORBIDDEN") ? SCAN_ACCESS_REFUSED : SCAN_LOAD_FAILED;
}

/** The Job Card's scan availability and latest scan; a refusal comes back as a message. */
function useJobCardScanQueries(jobCardId: string) {
  const availabilityState = useQuery_experimental({
    args: { jobCardId },
    query: api.crm.passportNameScans.getScanAvailability,
  });
  const scanState = useQuery_experimental({
    args: { jobCardId },
    query: api.crm.passportNameScans.getLatestScan,
  });
  return {
    availability: availabilityState.status === "success" ? availabilityState.data : undefined,
    refusal: scanQueryRefusal(availabilityState, scanState),
    scan: scanState.status === "success" ? scanState.data : undefined,
  };
}

type ScanAvailability = FunctionReturnType<typeof api.crm.passportNameScans.getScanAvailability>;

function JobCardScanView({
  availability,
  jobCardId,
  scan,
}: {
  availability: ScanAvailability | undefined;
  jobCardId: string;
  scan: LatestScan | null | undefined;
}) {
  // Untouched, the field shows the folder this Job Card is linked to.
  const [folderInput, setFolderInput] = useState<string | null>(null);
  const [showFolderForm, setShowFolderForm] = useState(false);
  // A new scan starts a fresh review: the key below drops edits made against the last one.
  const [reviewEpoch, setReviewEpoch] = useState(0);

  const run: ScanRunSummary | undefined = scan?.run;
  const boundFolderId = availability?.boundFolderId ?? null;
  const folder = folderInput ?? boundFolderId ?? "";
  const bound = boundFolderId
    ? { canRebind: availability?.canRebind ?? false, folderId: boundFolderId }
    : null;
  const running = run?.status === "listing" || run?.status === "scanning";
  const connected = availability?.connection === "connected";
  const folderFormVisible =
    connected && !running && (!run || showFolderForm || run.status === "failed");
  const handleStarted = () => {
    setShowFolderForm(false);
    setReviewEpoch((epoch) => epoch + 1);
  };
  return (
    <>
      <ScanNotices
        connection={availability?.connection}
        loading={availability === undefined}
        run={run}
      />
      {folderFormVisible ? (
        <FolderStarter
          bound={bound}
          folder={folder}
          jobCardId={jobCardId}
          onFolderChange={setFolderInput}
          onStarted={handleStarted}
        />
      ) : null}
      <ScanSummary onRestarted={handleStarted} run={run} />
      {scan ? (
        <ScanReview
          key={reviewEpoch}
          onRescan={connected && !folderFormVisible ? () => setShowFolderForm(true) : null}
          running={running}
          scan={scan}
        />
      ) : null}
    </>
  );
}

function JobCardScan({ jobCardId }: { jobCardId: string }) {
  const { availability, refusal, scan } = useJobCardScanQueries(jobCardId);
  if (refusal) {
    return (
      <p className={ERROR_CLASS} role="alert">
        {refusal}
      </p>
    );
  }
  return <JobCardScanView availability={availability} jobCardId={jobCardId} scan={scan} />;
}

function ScanBody({
  jobCards,
  onClose,
}: {
  jobCards: PassportNameScanJobCard[];
  onClose: () => void;
}) {
  const [jobCardId, setJobCardId] = useState(jobCards.length === 1 ? jobCards[0].id : "");
  return (
    <>
      <ScanHeader onClose={onClose} />
      <JobCardPicker jobCards={jobCards} onChange={setJobCardId} value={jobCardId} />
      {jobCardId ? <JobCardScan jobCardId={jobCardId} key={jobCardId} /> : null}
    </>
  );
}

export function PassportNameScanModal({
  jobCards,
  onClose,
  open,
}: {
  jobCards: PassportNameScanJobCard[];
  onClose: () => void;
  open: boolean;
}) {
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      onClose();
    }
  };
  return (
    <ControlledDialog
      backdropClassName="absolute inset-0 bg-slate-950/65"
      onOpenChange={handleOpenChange}
      open={open}
      popupClassName="relative max-h-[90vh] w-full max-w-7xl space-y-4 overflow-y-auto rounded-2xl border border-brand-border bg-white p-6 shadow-2xl"
      triggerless
      viewportClassName={`fixed inset-0 ${PORTAL_Z.nestedModal} grid place-items-center p-4`}
    >
      {open ? <ScanBody jobCards={jobCards} onClose={onClose} /> : null}
    </ControlledDialog>
  );
}
