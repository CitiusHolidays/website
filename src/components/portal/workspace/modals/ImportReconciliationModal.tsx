"use client";

import Link from "next/link";
import { useState } from "react";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { PanelHead, PortalPanel } from "@/components/portal/PortalPanel";
import { Button } from "@/components/ui/application-button";
import { formatCount } from "@/lib/countMessage";
import { downloadPassengerImportReportCsv } from "@/lib/portal/importReconciliation";
import { importCountsText } from "@/lib/portal/importResultMessages";

const PAGE_SIZE = 50;

/** The import under the report starts again at its first field: the button that opened this is off. */
const importField = () =>
  document.querySelector<HTMLElement>('[data-import-panel] [role="combobox"]');

function dispositionClass(disposition: PassengerImportReportDisposition) {
  if (disposition === "failed") {
    return "font-medium text-portal-danger";
  }
  return disposition === "warning" ? "font-medium text-portal-attention" : "";
}

function ReportedPerson({ children, href }: { children: string; href: string | undefined }) {
  return href ? (
    <Link className="font-medium text-brand-dark underline" href={href} prefetch={false}>
      {children}
    </Link>
  ) : (
    children
  );
}

export type PassengerImportReportDisposition =
  | "created"
  | "failed"
  | "left out"
  | "unchanged"
  | "updated"
  | "warning";

export interface PassengerImportReportRow {
  disposition: PassengerImportReportDisposition;
  message: string;
  rowNumber: number;
  travellerName: string;
}

/** Says up front that something of the sheet was left out, because the list can be long. */
function NotTaken({ rows }: { rows: readonly PassengerImportReportRow[] }) {
  const count = rows.filter(({ disposition }) => disposition === "warning").length;
  return count > 0 ? (
    <p className="mt-1 text-portal-attention">
      {formatCount(count, "line")} below {count === 1 ? "needs" : "need"} a look: something in the
      sheet was not saved.
    </p>
  ) : null;
}

function ReportLine({
  personHref,
  row,
}: Pick<ImportReconciliationModalProps, "personHref"> & { row: PassengerImportReportRow }) {
  return (
    <tr className="border-brand-border border-t align-top">
      <td className="py-2.5 pr-3 tabular-nums">{row.rowNumber}</td>
      <td className="py-2.5 pr-3">
        <ReportedPerson href={personHref?.(row.travellerName)}>
          {row.travellerName || "—"}
        </ReportedPerson>
      </td>
      <td className={`py-2.5 pr-3 capitalize ${dispositionClass(row.disposition)}`}>
        {row.disposition}
      </td>
      <td className="py-2.5 text-brand-muted">{row.message || "—"}</td>
    </tr>
  );
}

export interface PassengerImportReportSummary {
  created?: number;
  failed?: number;
  leftOut?: number;
  total?: number;
  unchanged?: number;
  updated?: number;
}

export interface ImportReconciliationModalProps {
  jobCode?: string;
  /** Back to the import, ready for another file. */
  onBack: () => void;
  onClose: () => void;
  open: boolean;
  /** Where a person can be corrected, for a name that has such a place. */
  personHref?: (travellerName: string) => string | undefined;
  roomSummaryText?: string;
  rows?: PassengerImportReportRow[];
  summary?: PassengerImportReportSummary;
}

/** One report. Each opening mounts a new one, so it starts at its first page. */
function ImportReport({
  jobCode,
  onDone,
  personHref,
  roomSummaryText,
  rows,
  summary,
}: Pick<
  ImportReconciliationModalProps,
  "jobCode" | "personHref" | "roomSummaryText" | "summary"
> & {
  onDone: () => void;
  rows: PassengerImportReportRow[];
}) {
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const start = page * PAGE_SIZE;
  const pageRows = rows.slice(start, start + PAGE_SIZE);
  const previousPage = () => setPage((value) => Math.max(0, value - 1));
  const nextPage = () => setPage((value) => Math.min(pageCount - 1, value + 1));
  const downloadReport = () =>
    downloadPassengerImportReportCsv(
      rows,
      jobCode ? `${jobCode}-import-reconciliation.csv` : "import-reconciliation.csv"
    );

  return (
    <>
      <PanelHead title="What the upload did" />

      <div className="min-h-0 flex-1 overflow-auto overscroll-contain px-6 max-sm:px-4">
        <div className="py-4 text-brand-muted text-sm tabular-nums">
          <p>
            {jobCode ? `${jobCode} · ` : ""}
            {importCountsText(summary ?? {})}, failed {summary?.failed ?? 0} of{" "}
            {summary?.total ?? rows.length}.
          </p>
          <NotTaken rows={rows} />
          {roomSummaryText ? <p className="mt-1">Room summary: {roomSummaryText}</p> : null}
        </div>
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-white text-[length:var(--portal-meta-size)] text-brand-muted">
            <tr className="h-10">
              <th className="pr-3 font-medium">Row</th>
              <th className="pr-3 font-medium">Traveller</th>
              <th className="pr-3 font-medium">Result</th>
              <th className="font-medium">Message</th>
            </tr>
          </thead>
          <tbody className="text-brand-dark">
            {pageRows.map((row) => (
              <ReportLine
                key={`${row.rowNumber}-${row.travellerName}-${row.disposition}-${row.message}`}
                personHref={personHref}
                row={row}
              />
            ))}
          </tbody>
        </table>
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-brand-border border-t px-6 py-3 max-sm:px-4 max-sm:pb-[max(0.75rem,var(--safe-area-inset-bottom))]">
        {pageCount > 1 ? (
          <div className="flex items-center gap-2 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums max-sm:w-full max-sm:justify-between">
            <Button
              className="portal-small-btn disabled:opacity-50"
              disabled={page <= 0}
              onClick={previousPage}
              type="button"
            >
              Previous
            </Button>
            <span>
              Page {page + 1} of {pageCount}
            </span>
            <Button
              className="portal-small-btn disabled:opacity-50"
              disabled={page + 1 >= pageCount}
              onClick={nextPage}
              type="button"
            >
              Next
            </Button>
          </div>
        ) : null}
        <div className="ml-auto flex gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
          <Button className="portal-outline-btn" onClick={downloadReport} type="button">
            Download CSV
          </Button>
          <Button className="portal-primary-btn" onClick={onDone} type="button">
            Done
          </Button>
        </div>
      </footer>
    </>
  );
}

export function ImportReconciliationModal({
  open,
  onBack,
  onClose,
  jobCode,
  personHref,
  roomSummaryText,
  rows = [],
  summary,
}: ImportReconciliationModalProps) {
  const [goesBack, setGoesBack] = useState(false);
  const backToImport = () => {
    setGoesBack(true);
    onBack();
  };
  const closeAll = () => {
    setGoesBack(false);
    onClose();
  };

  return (
    <PortalPanel
      backLabel="Back to import"
      finalFocus={goesBack ? importField : undefined}
      onBack={backToImport}
      onClose={closeAll}
      open={open}
      wide
    >
      <PortalDialogContents open={open}>
        {open ? (
          <ImportReport
            jobCode={jobCode}
            onDone={closeAll}
            personHref={personHref}
            roomSummaryText={roomSummaryText}
            rows={rows}
            summary={summary}
          />
        ) : null}
      </PortalDialogContents>
    </PortalPanel>
  );
}
