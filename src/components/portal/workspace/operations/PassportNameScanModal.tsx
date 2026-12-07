"use client";

import { api } from "@convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import { ControlledDialog, ControlledDialogTitle } from "@/components/ui/application-dialog";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { Badge } from "../portalWorkspaceListUi";
import {
  applyItems,
  applyRefusalMessage,
  CONNECTION_MESSAGES,
  effectiveReviewRow,
  fileFailureMessage,
  runFailureMessage,
  type ScanConnectionState,
  type ScanResultRow,
  type ScanReviewDraft,
  sourceLabel,
  warningMessage,
} from "./passportNameScanPresentation";

/**
 * Passport Name Scan (ADR 0021): staff point a scan at the Drive folder holding one Job Card's
 * passport scans, then confirm the names it read. Nothing reaches a traveller until staff tick a
 * row and press Apply; the server re-checks every row.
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
  folder,
  onFolderChange,
  onSubmit,
  starting,
}: {
  folder: string;
  onFolderChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  starting: boolean;
}) {
  return (
    <form className="space-y-2" onSubmit={onSubmit}>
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
          Read names
        </Button>
      </div>
      <p className="text-brand-muted text-xs" id="passport-name-scan-folder-help">
        Share the folder with the CRM Google account first. Up to 300 files in the folder itself are
        read; subfolders are skipped.
      </p>
    </form>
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
        aria-label="Passport name scan progress"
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

function ReviewRow({
  draft,
  onDismiss,
  onDraftChange,
  refusal,
  row,
  travellers,
}: {
  draft: ScanReviewDraft | undefined;
  onDismiss: (resultId: string) => void;
  onDraftChange: (resultId: string, patch: ScanReviewDraft) => void;
  refusal: string | undefined;
  row: ScanResultRow;
  travellers: ScanTraveller[];
}) {
  const effective = effectiveReviewRow(row, draft);
  const fileName = row.driveFileName;
  if (row.ocrStatus === "queued") {
    return (
      <tr className="border-brand-border border-t align-top">
        <td className="p-2" />
        <td className="break-all p-2 text-brand-dark">{fileName}</td>
        <td className="p-2 text-brand-muted" colSpan={4}>
          Waiting to be read
        </td>
      </tr>
    );
  }
  if (row.ocrStatus === "failed") {
    return (
      <tr className="border-brand-border border-t align-top">
        <td className="p-2" />
        <td className="break-all p-2 text-brand-dark">{fileName}</td>
        <td className="p-2 text-red-600" colSpan={4}>
          {fileFailureMessage(row.failureCode)}
        </td>
      </tr>
    );
  }
  const applied = row.reviewStatus === "applied";
  const dismissed = row.reviewStatus === "dismissed";
  const editable = effective.selectable;
  const set = (patch: ScanReviewDraft) => onDraftChange(row.id, patch);
  return (
    <tr className="border-brand-border border-t align-top">
      <td className="p-2">
        <input
          aria-label={`Apply the name read from ${fileName}`}
          checked={effective.selected}
          className="mt-2 size-4"
          disabled={!(editable && effective.travellerId)}
          onChange={(event) => set({ selected: event.target.checked })}
          type="checkbox"
        />
      </td>
      <td className="break-all p-2 text-brand-dark">
        {fileName}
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
      <td className="space-y-1 p-2 text-xs">
        {applied ? <Badge label="Applied" tone="green" /> : null}
        {dismissed ? <Badge label="Dismissed" tone="gray" /> : null}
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
    </tr>
  );
}

function ReviewTable({
  drafts,
  onDismiss,
  onDraftChange,
  refusals,
  results,
  travellers,
}: {
  drafts: Record<string, ScanReviewDraft | undefined>;
  onDismiss: (resultId: string) => void;
  onDraftChange: (resultId: string, patch: ScanReviewDraft) => void;
  refusals: Record<string, string | undefined>;
  results: ScanResultRow[];
  travellers: ScanTraveller[];
}) {
  return (
    <div className="max-h-[50vh] overflow-auto rounded-lg border border-brand-border">
      <table className="w-full min-w-[48rem] text-left text-sm">
        <caption className="sr-only">Names read from the Drive folder</caption>
        <thead className="bg-brand-light text-brand-muted text-xs">
          <tr>
            <th className="p-2" scope="col">
              <span className="sr-only">Apply</span>
            </th>
            <th className="p-2" scope="col">
              File
            </th>
            <th className="p-2" scope="col">
              Surname
            </th>
            <th className="p-2" scope="col">
              Given names
            </th>
            <th className="p-2" scope="col">
              Traveller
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
              refusal={refusals[row.id]}
              row={row}
              travellers={travellers}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface ScanRunSummary {
  failureCode?: string;
  moreThanCap: boolean;
  namedFiles: number;
  processedFiles: number;
  status: "completed" | "failed" | "listing" | "scanning";
  totalFiles: number;
}

type ScanToast = ReturnType<typeof usePortalToast>;

function announceApplyOutcomes(
  toast: ScanToast,
  outcomes: Array<{ outcome: string; resultId: string }>,
  refusedCount: number
) {
  const appliedCount = outcomes.length - refusedCount;
  if (appliedCount > 0) {
    toast.success(
      `${appliedCount} ${appliedCount === 1 ? "name" : "names"} applied to travellers.`
    );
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
          Read names from Google Drive
        </ControlledDialogTitle>
        <button className="text-brand-muted hover:text-brand-dark" onClick={onClose} type="button">
          Close
        </button>
      </div>
      <p className="text-brand-muted text-sm">
        Reads each passport's name only. Passport numbers, dates and other details are never stored.
        Check every name before applying it.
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

function ScanSummary({ run }: { run: ScanRunSummary | undefined }) {
  const running = run?.status === "listing" || run?.status === "scanning";
  return (
    <div aria-live="polite">
      {running ? <ScanProgress processed={run.processedFiles} total={run.totalFiles} /> : null}
      {run?.status === "completed" ? (
        <p className="text-brand-dark text-sm">
          Read {run.namedFiles} of {run.totalFiles} files.
          {run.moreThanCap
            ? " The folder holds more than 300 files; only the first 300 were read. Split the folder and scan the rest."
            : ""}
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
        Apply selected names{count > 0 ? ` (${count})` : ""}
      </Button>
    </div>
  );
}

function FolderStarter({
  folder,
  jobCardId,
  onFolderChange,
  onStarted,
}: {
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
  const applyNames = useMutation(api.crm.passportNameScans.applyNames);
  const dismissResult = useMutation(api.crm.passportNameScans.dismissResult);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, ScanReviewDraft | undefined>>({});
  const [refusals, setRefusals] = useState<Record<string, string | undefined>>({});

  const results: ScanResultRow[] = scan.results;
  const items = applyItems(results, drafts);
  const handleDraftChange = (resultId: string, patch: ScanReviewDraft) =>
    setDrafts((current) => ({ ...current, [resultId]: { ...current[resultId], ...patch } }));
  const handleDismiss = async (resultId: string) => {
    try {
      await dismissResult({ resultId });
    } catch (err) {
      toast.error(formatConvexError(err, "Unable to dismiss this row."));
    }
  };
  const handleApply = async () => {
    if (items.length === 0) {
      return;
    }
    setApplying(true);
    setError("");
    try {
      const { outcomes } = await applyNames({ items, runId: scan.run.id });
      const refused = outcomes.filter((outcome) => outcome.outcome === "refused");
      setRefusals(
        Object.fromEntries(
          refused.map((outcome) => [outcome.resultId, applyRefusalMessage(outcome.reason)])
        )
      );
      announceApplyOutcomes(toast, outcomes, refused.length);
    } catch (err) {
      setError(formatConvexError(err, "Unable to apply these names. Try again."));
    }
    setApplying(false);
  };

  return (
    <>
      {error ? (
        <p className={ERROR_CLASS} role="alert">
          {error}
        </p>
      ) : null}
      {results.length > 0 ? (
        <ReviewTable
          drafts={drafts}
          onDismiss={handleDismiss}
          onDraftChange={handleDraftChange}
          refusals={refusals}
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

function JobCardScan({ jobCardId }: { jobCardId: string }) {
  const [folder, setFolder] = useState("");
  const [showFolderForm, setShowFolderForm] = useState(false);
  // A new scan starts a fresh review: the key below drops edits made against the last one.
  const [reviewEpoch, setReviewEpoch] = useState(0);
  const availability = useQuery(api.crm.passportNameScans.getScanAvailability, { jobCardId });
  const scan = useQuery(api.crm.passportNameScans.getLatestScan, { jobCardId });

  const run: ScanRunSummary | undefined = scan?.run;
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
          folder={folder}
          jobCardId={jobCardId}
          onFolderChange={setFolder}
          onStarted={handleStarted}
        />
      ) : null}
      <ScanSummary run={run} />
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
      popupClassName="relative max-h-[90vh] w-full max-w-5xl space-y-4 overflow-y-auto rounded-2xl border border-brand-border bg-white p-6 shadow-2xl"
      triggerless
      viewportClassName={`fixed inset-0 ${PORTAL_Z.nestedModal} grid place-items-center p-4`}
    >
      {open ? <ScanBody jobCards={jobCards} onClose={onClose} /> : null}
    </ControlledDialog>
  );
}
