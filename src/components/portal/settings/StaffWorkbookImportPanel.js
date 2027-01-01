"use client";

import { api } from "@convex/_generated/api";
import { useConvex, useMutation } from "convex/react";
import { Loader2 } from "lucide-react";
import { useReducer } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { SavingFields } from "@/components/portal/SavingFields";
import { Checkbox } from "@/components/ui/application-checkbox";
import { mapMutationError } from "@/lib/portal/runMutation";
import { parseStaffWorkbookFile, STAFF_WORKBOOK_ACCEPT } from "@/lib/portal/staffWorkbookImport";
import { Badge } from "../workspace/portalWorkspaceListUi";

const ACCEPTABLE_ACTIONS = new Set(["created", "updated"]);
const EMPTY_ROWS = [];

const AFTER_FIELD_LABELS = [
  ["roles", "Roles"],
  ["department", "Department"],
  ["function", "Function / job role"],
  ["mobile", "Mobile"],
  ["location", "Location"],
  ["leaveLevel1ApproverName", "Level 1 approver"],
  ["leaveEscalationApproverName", "Escalation approver"],
  ["leaveFinalAuthorityName", "Final authority"],
  ["leaveHrCopyName", "HR copy"],
];

const ACTION_LABELS = {
  created: "New",
  skipped: "Skipped",
  unchanged: "No change",
  updated: "Changed",
};

function defaultAcceptedEmails(previewRows) {
  const emails = new Set();
  for (const row of previewRows) {
    if (ACCEPTABLE_ACTIONS.has(row.action) && row.emailNormalized) {
      emails.add(row.emailNormalized);
    }
  }
  return emails;
}

function formatFieldValue(value) {
  if (Array.isArray(value)) {
    return value.length > 0 ? value.join(", ") : "-";
  }
  const text = String(value ?? "").trim();
  return text || "-";
}

function actionTone(action) {
  if (action === "created") {
    return "green";
  }
  if (action === "updated") {
    return "blue";
  }
  if (action === "unchanged") {
    return "gray";
  }
  return "amber";
}

function ActionBadge({ action }) {
  return <Badge label={ACTION_LABELS[action] || action} tone={actionTone(action)} />;
}

function SummaryTiles({ isBusy, totals }) {
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-5">
      {totals.map(([label, value]) => (
        <div key={label}>
          <div className="text-[length:var(--portal-meta-size)] text-brand-muted">{label}</div>
          <div className="mt-0.5 font-heading font-semibold text-2xl text-brand-dark tabular-nums">
            {isBusy === true && value === "-" ? "…" : String(value)}
          </div>
        </div>
      ))}
    </div>
  );
}

function IssueList({ title, rows }) {
  if (rows.length === 0) {
    return null;
  }
  return (
    <div className="border-brand-border border-t pt-4">
      <div className="flex items-center gap-2.5 font-medium text-brand-dark text-sm">
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full bg-portal-attention-mark"
        />
        {title}
      </div>
      <div className="mt-1.5 space-y-1 ps-4.5 text-brand-muted text-sm">
        {rows.map((row) => (
          <div
            key={row.id || `${row.sourceSheet}:${row.sourceRowNumber}:${row.reason || row.message}`}
          >
            {row.sourceSheet} row {row.sourceRowNumber}: {row.message || row.reason}
          </div>
        ))}
      </div>
    </div>
  );
}

function PreviewRowCard({ row, accepted, onToggle }) {
  const after = row.after || {};
  const changedFields = new Set((row.changes || []).map((change) => change.field));
  const canAccept = ACCEPTABLE_ACTIONS.has(row.action);
  const handleToggle = (checked) => onToggle(row.emailNormalized, checked);

  return (
    <div className="py-3 text-sm">
      <div className="flex flex-wrap items-start gap-3">
        <Checkbox
          aria-label={`Accept ${row.email || row.name || "row"}`}
          checked={canAccept && accepted}
          className="mt-1 flex items-center gap-2"
          disabled={!canAccept}
          onCheckedChange={handleToggle}
        >
          <span className="sr-only">Accept row</span>
        </Checkbox>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <ActionBadge action={row.action} />
            <span className="font-semibold text-brand-dark">{row.name || row.email}</span>
            <span className="text-brand-muted">{row.email}</span>
            {row.sourceSheet ? (
              <span className="text-[length:var(--portal-meta-size)] text-brand-muted">
                {row.sourceSheet} row {row.sourceRowNumber}
              </span>
            ) : null}
          </div>
          {row.message ? <div className="text-portal-attention">{row.message}</div> : null}
          {(row.changes || []).length > 0 && (
            <div>
              <div className="text-[length:var(--portal-meta-size)] text-brand-muted">
                Changed fields
              </div>
              <ul className="mt-0.5 space-y-1 text-brand-dark">
                {row.changes.map((change) => (
                  <li key={change.field}>
                    <span className="font-medium">
                      {AFTER_FIELD_LABELS.find(([key]) => key === change.field)?.[1] ||
                        change.field}
                      :
                    </span>{" "}
                    {formatFieldValue(change.before)} → {formatFieldValue(change.after)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <details
            className="text-[length:var(--portal-meta-size)]"
            open={row.action === "created"}
          >
            <summary className="flex min-h-11 cursor-pointer items-center text-brand-muted">
              Show all fields
            </summary>
            <div className="grid gap-x-6 gap-y-3 pb-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {AFTER_FIELD_LABELS.map(([field, label]) => (
                <div key={field}>
                  <div className="text-[length:var(--portal-meta-size)] text-brand-muted">
                    {label}
                  </div>
                  <div
                    className={`mt-0.5 text-brand-dark ${changedFields.has(field) ? "font-semibold" : ""}`}
                  >
                    {formatFieldValue(after[field])}
                  </div>
                </div>
              ))}
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}

const INITIAL_STATE = {
  acceptedEmails: new Set(),
  applyResult: null,
  error: "",
  fileName: "",
  isApplying: false,
  isParsing: false,
  isPreviewing: false,
  parsed: null,
  preview: null,
};

function toggleAcceptedEmail(state, action) {
  const acceptedEmails = new Set(state.acceptedEmails);
  if (action.checked) {
    acceptedEmails.add(action.emailNormalized);
  } else {
    acceptedEmails.delete(action.emailNormalized);
  }
  return { ...state, acceptedEmails };
}

const STAFF_IMPORT_REDUCERS = new Map([
  [
    "fileSelected",
    (_state, action) => ({
      ...INITIAL_STATE,
      fileName: action.fileName,
      isParsing: true,
    }),
  ],
  ["parseSuccess", (state, action) => ({ ...state, isParsing: false, parsed: action.parsed })],
  ["parseFailure", (state, action) => ({ ...state, error: action.error, isParsing: false })],
  [
    "previewStart",
    (state, action) => ({
      ...state,
      applyResult: action.clearApplyResult ? null : state.applyResult,
      error: "",
      isPreviewing: true,
    }),
  ],
  [
    "previewSuccess",
    (state, action) => ({
      ...state,
      acceptedEmails: defaultAcceptedEmails(action.preview.rows),
      isPreviewing: false,
      preview: action.preview,
    }),
  ],
  [
    "previewFailure",
    (state, action) => ({
      ...state,
      acceptedEmails: new Set(),
      error: action.error,
      isPreviewing: false,
      preview: null,
    }),
  ],
  ["toggleAccepted", toggleAcceptedEmail],
  ["setAcceptedEmails", (state, action) => ({ ...state, acceptedEmails: action.acceptedEmails })],
  ["applyStart", (state) => ({ ...state, error: "", isApplying: true })],
  [
    "applySuccess",
    (state, action) => ({ ...state, applyResult: action.applyResult, isApplying: false }),
  ],
  ["applyFailure", (state, action) => ({ ...state, error: action.error, isApplying: false })],
  ["setError", (state, action) => ({ ...state, error: action.error })],
  ["reset", () => INITIAL_STATE],
]);

function reducer(state, action) {
  const reduce = STAFF_IMPORT_REDUCERS.get(action.type);
  return reduce ? reduce(state, action) : state;
}

function useStaffWorkbookImportController() {
  const toast = usePortalToast();
  const convex = useConvex();
  const applyStaffWorkbookUpdates = useMutation(
    api.crm.staffWorkbookUpdates.applyStaffWorkbookUpdates
  );

  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const {
    fileName,
    parsed,
    preview,
    acceptedEmails,
    applyResult,
    isParsing,
    isPreviewing,
    isApplying,
    error,
  } = state;

  const parsedRows = parsed?.rows || EMPTY_ROWS;
  const parserSkipped = parsed?.skipped || EMPTY_ROWS;
  const previewRows = preview?.rows || EMPTY_ROWS;
  const previewSummary = preview?.summary;

  const applicableRows = previewRows.filter((row) => ACCEPTABLE_ACTIONS.has(row.action));

  const allApplicableAccepted =
    applicableRows.length > 0 &&
    applicableRows.every((row) => acceptedEmails.has(row.emailNormalized));

  const runPreview = async (rows, options = {}) => {
    dispatch({ clearApplyResult: options.clearApplyResult !== false, type: "previewStart" });
    try {
      const result = await convex.query(api.crm.staffWorkbookUpdates.previewStaffWorkbookUpdates, {
        rows,
      });
      dispatch({ preview: result, type: "previewSuccess" });
    } catch (err) {
      dispatch({
        error: mapMutationError(err, "Unable to preview staff workbook updates."),
        type: "previewFailure",
      });
    }
  };

  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    dispatch({ fileName: file.name, type: "fileSelected" });
    try {
      const result = await parseStaffWorkbookFile(file);
      dispatch({ parsed: result, type: "parseSuccess" });
      if (result.rows.length > 0) {
        await runPreview(result.rows);
      }
    } catch (err) {
      dispatch({
        error: mapMutationError(err, "Unable to read leave matrix workbook."),
        type: "parseFailure",
      });
    }
    event.target.value = "";
  };

  const toggleAccepted = (emailNormalized, checked) => {
    if (!emailNormalized) {
      return;
    }
    dispatch({ checked, emailNormalized, type: "toggleAccepted" });
  };

  const toggleAllApplicable = (checked) => {
    dispatch({
      acceptedEmails: checked ? defaultAcceptedEmails(applicableRows) : new Set(),
      type: "setAcceptedEmails",
    });
  };

  const handleApply = async () => {
    if (!parsedRows.length) {
      return;
    }
    const accepted = Array.from(acceptedEmails);
    if (accepted.length === 0) {
      dispatch({ error: "Select at least one created or updated row to apply.", type: "setError" });
      return;
    }

    dispatch({ type: "applyStart" });
    try {
      const result = await applyStaffWorkbookUpdates({
        acceptedEmailNormalized: accepted,
        rows: parsedRows,
      });
      dispatch({ applyResult: result, type: "applySuccess" });
      const { created = 0, updated = 0, unchanged = 0, skipped = 0 } = result.summary || {};
      toast.success(
        `Staff workbook applied: ${created} created, ${updated} updated, ${unchanged} unchanged, ${skipped} skipped.`
      );
      await runPreview(parsedRows, { clearApplyResult: false });
    } catch (err) {
      dispatch({
        error: mapMutationError(
          err,
          "Unable to apply staff updates. Review the workbook and try again."
        ),
        type: "applyFailure",
      });
    }
  };

  const handleReset = () => {
    dispatch({ type: "reset" });
  };

  const busy = isParsing || isPreviewing || isApplying;
  const acceptedCount = applicableRows.filter((row) =>
    acceptedEmails.has(row.emailNormalized)
  ).length;

  return {
    acceptedCount,
    acceptedEmails,
    allApplicableAccepted,
    applicableRows,
    applyResult,
    busy,
    error,
    fileName,
    handleApply,
    handleFile,
    handleReset,
    isApplying,
    isParsing,
    isPreviewing,
    parsed,
    parsedRows,
    parserSkipped,
    preview,
    previewRows,
    previewSummary,
    toggleAccepted,
    toggleAllApplicable,
  };
}

const ISSUE_PREVIEW_LIMIT = 12;

function rowsSuffix(count) {
  return count === 1 ? "" : "s";
}

function selectionSummary(acceptedCount) {
  if (acceptedCount > 0) {
    return ` ${acceptedCount} row${rowsSuffix(acceptedCount)} selected to apply.`;
  }
  return " No rows selected to apply.";
}

function previewSkippedIssues(previewRows) {
  return previewRows
    .filter((row) => row.action === "skipped")
    .slice(0, ISSUE_PREVIEW_LIMIT)
    .map((row) => ({
      message: row.message || "Skipped",
      sourceRowNumber: row.sourceRowNumber,
      sourceSheet: row.sourceSheet,
    }));
}

function workbookTotals({ parsed, parsedRows, parserSkipped, previewSummary }) {
  return [
    ["Rows read", parsed ? parsedRows.length : "-"],
    ["Couldn't read", parsed ? parserSkipped.length : "-"],
    ["New staff", previewSummary?.created ?? "-"],
    ["Changes", previewSummary?.updated ?? "-"],
    ["No change", previewSummary?.unchanged ?? "-"],
  ];
}

function WorkbookImportNotices({ acceptedCount, applyResult, error, previewSummary }) {
  return (
    <>
      {previewSummary ? (
        <div className="text-brand-muted text-sm">
          Preview skipped {previewSummary.skipped} row{rowsSuffix(previewSummary.skipped)}.
          {selectionSummary(acceptedCount)}
        </div>
      ) : null}
      {error ? (
        <div className="portal-form-alert" role="alert">
          {error}
        </div>
      ) : null}
      {applyResult?.summary ? (
        <div className="font-medium text-portal-success text-sm">
          Last apply: {applyResult.summary.created} created, {applyResult.summary.updated} updated,{" "}
          {applyResult.summary.unchanged} unchanged, {applyResult.summary.skipped} skipped.
        </div>
      ) : null}
    </>
  );
}

function WorkbookImportStatus({
  acceptedCount,
  applyResult,
  error,
  isParsing,
  isPreviewing,
  parsed,
  parsedRows,
  parserSkipped,
  previewRows,
  previewSummary,
}) {
  const previewSkippedRows = previewSkippedIssues(previewRows);
  return (
    <>
      <WorkbookImportNotices
        acceptedCount={acceptedCount}
        applyResult={applyResult}
        error={error}
        previewSummary={previewSummary}
      />
      <SummaryTiles
        isBusy={isParsing || isPreviewing}
        totals={workbookTotals({ parsed, parsedRows, parserSkipped, previewSummary })}
      />
      {parserSkipped.length > 0 ? (
        <IssueList
          rows={parserSkipped.slice(0, ISSUE_PREVIEW_LIMIT)}
          title="Rows the workbook reader couldn't read"
        />
      ) : null}
      {previewSkippedRows.length > 0 ? (
        <IssueList rows={previewSkippedRows} title="Rows the preview skipped" />
      ) : null}
    </>
  );
}

function WorkbookImportReview({
  acceptedEmails,
  allApplicableAccepted,
  applicableRows,
  busy,
  previewRows,
  toggleAccepted,
  toggleAllApplicable,
}) {
  if (previewRows.length === 0) {
    return null;
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="font-heading font-semibold text-base text-brand-dark">Review changes</div>
        {applicableRows.length > 0 ? (
          <Checkbox
            aria-label={`Accept all created/updated rows (${applicableRows.length})`}
            checked={allApplicableAccepted}
            className="flex items-center gap-2 text-brand-dark text-sm"
            disabled={busy}
            onCheckedChange={toggleAllApplicable}
          >
            Accept all created/updated rows ({applicableRows.length})
          </Checkbox>
        ) : null}
      </div>
      <div className="max-h-[32rem] overflow-y-auto border-brand-border border-y pr-1">
        <SavingFields className="min-w-0 divide-y divide-brand-border" saving={busy}>
          {previewRows.map((row) => (
            <PreviewRowCard
              accepted={acceptedEmails.has(row.emailNormalized)}
              key={row.emailNormalized || `${row.sourceSheet}:${row.sourceRowNumber}`}
              onToggle={toggleAccepted}
              row={row}
            />
          ))}
        </SavingFields>
      </div>
    </div>
  );
}

function WorkbookImportActions({
  acceptedCount,
  busy,
  fileName,
  handleApply,
  handleReset,
  isApplying,
  parsed,
  parsedRows,
  preview,
}) {
  const applyLabel = `Apply ${acceptedCount} accepted row${acceptedCount === 1 ? "" : "s"}`;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {parsed || preview || fileName ? (
        <button className="portal-outline-btn" disabled={busy} onClick={handleReset} type="button">
          Reset
        </button>
      ) : null}
      <button
        className="portal-primary-btn disabled:opacity-60"
        disabled={busy || !parsedRows.length || acceptedCount === 0}
        onClick={handleApply}
        type="button"
      >
        {isApplying ? (
          <span className="inline-flex items-center gap-2">
            <Loader2 className="animate-spin" size={14} />
            Applying…
          </span>
        ) : (
          applyLabel
        )}
      </button>
    </div>
  );
}

export function StaffWorkbookImportPanel({ onClose }) {
  const {
    acceptedCount,
    acceptedEmails,
    allApplicableAccepted,
    applicableRows,
    applyResult,
    busy,
    error,
    fileName,
    handleApply,
    handleFile,
    handleReset,
    isApplying,
    isParsing,
    isPreviewing,
    parsed,
    parsedRows,
    parserSkipped,
    preview,
    previewRows,
    previewSummary,
    toggleAccepted,
    toggleAllApplicable,
  } = useStaffWorkbookImportController();

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-heading font-semibold text-base text-brand-dark">
            Leave matrix workbook
          </h2>
          <p className="mt-0.5 max-w-3xl text-[length:var(--portal-meta-size)] text-brand-muted">
            Upload the staff leave matrix workbook to review new or changed staff records and
            approver routing before applying.
          </p>
        </div>
        {onClose ? (
          <button
            className="portal-small-btn min-h-11 md:min-h-9"
            disabled={busy}
            onClick={onClose}
            type="button"
          >
            Close workbook import
          </button>
        ) : null}
      </div>

      <div className="space-y-6">
        <label className="block">
          <span className="font-medium text-brand-dark text-sm">Leave matrix spreadsheet</span>
          <span
            className="mt-0.5 block text-[length:var(--portal-meta-size)] text-brand-muted"
            id="staff-workbook-format"
          >
            Excel workbook (.xlsx). Save an older .xls or a .csv file as .xlsx first.
          </span>
          <input
            accept={STAFF_WORKBOOK_ACCEPT}
            aria-describedby="staff-workbook-format"
            className="portal-file-input mt-1.5 disabled:opacity-60"
            disabled={busy}
            onChange={handleFile}
            type="file"
          />
          {fileName ? (
            <span className="mt-2 block text-[length:var(--portal-meta-size)] text-brand-muted">
              {fileName}
            </span>
          ) : null}
        </label>

        <WorkbookImportStatus
          acceptedCount={acceptedCount}
          applyResult={applyResult}
          error={error}
          isParsing={isParsing}
          isPreviewing={isPreviewing}
          parsed={parsed}
          parsedRows={parsedRows}
          parserSkipped={parserSkipped}
          previewRows={previewRows}
          previewSummary={previewSummary}
        />
        <WorkbookImportReview
          acceptedEmails={acceptedEmails}
          allApplicableAccepted={allApplicableAccepted}
          applicableRows={applicableRows}
          busy={busy}
          previewRows={previewRows}
          toggleAccepted={toggleAccepted}
          toggleAllApplicable={toggleAllApplicable}
        />
        <WorkbookImportActions
          acceptedCount={acceptedCount}
          busy={busy}
          fileName={fileName}
          handleApply={handleApply}
          handleReset={handleReset}
          isApplying={isApplying}
          parsed={parsed}
          parsedRows={parsedRows}
          preview={preview}
        />
      </div>
    </section>
  );
}
