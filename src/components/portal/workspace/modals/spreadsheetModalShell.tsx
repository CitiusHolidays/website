"use client";

import { X } from "lucide-react";
import { type ChangeEvent, type ReactNode, use, useEffect, useId, useRef } from "react";
import { useDialogPresence } from "@/components/portal/dialogPresence";
import { usePortalConfirmActive } from "@/components/portal/PortalConfirmDialog";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { FileField, FileRow } from "@/components/portal/PortalModalForm";
import { Button } from "@/components/ui/application-button";
import { ControlledDialog, ControlledDialogTitle } from "@/components/ui/application-dialog";
import { formatCount } from "@/lib/countMessage";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { SheetInPanelContext } from "./sheetInPanel";
import type { SpreadsheetImportIssueRow } from "./spreadsheetModalRuntime";

const SHEET_WIDTH = {
  compact: "max-w-xl",
  table: "max-w-5xl",
} as const;

const ignoreOpenChange = () => undefined;

/**
 * The frame of the staff forms, for dialogs that read or write a spreadsheet: title, scrolling body,
 * then a footer that always shows. `close` asks first when a chosen file would be lost; Escape
 * goes through it too. A click outside does nothing, and nothing closes while a file is on its way.
 */
export function ImportModalShell({
  actions,
  busy = false,
  children,
  close,
  error = "",
  inFront,
  open: asked,
  size = "table",
  status,
  statusId,
  subtitle = "Choose a file, check what will change, then upload. Nothing is saved before you upload.",
  title,
}: {
  /** Footer buttons after Cancel; the filled one comes last. */
  actions: ReactNode;
  /** An upload is running, and its page cannot be left. */
  busy?: boolean;
  children: ReactNode;
  close: () => void;
  error?: string;
  /** A dialog that opens over this one. It closes by itself, also when both close at once. */
  inFront?: ReactNode;
  open: boolean;
  size?: keyof typeof SHEET_WIDTH;
  /** One line beside the buttons: what is still needed, or what the filled button will do. */
  status?: ReactNode;
  /** For the filled button's `aria-describedby`, so its reason to be off is read with it. */
  statusId?: string;
  subtitle?: string;
  title: string;
}) {
  const isInPanel = use(SheetInPanelContext);
  const confirmActive = usePortalConfirmActive();
  const { gone, leaving } = useDialogPresence();
  const open = asked && !leaving;
  const popupRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  // The dialog itself never closes: `close` decides, and may ask first.
  const handOverClose = () => {
    close();
    return false;
  };
  const resolveInitialFocus = () =>
    popupRef.current?.querySelector<HTMLElement>('[role="combobox"]') ?? popupRef.current;

  useEffect(() => {
    if (error) {
      errorRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [error]);

  if (isInPanel) {
    return (
      <div className="grid gap-4">
        {error ? (
          <div className="portal-form-alert" ref={errorRef} role="alert">
            {error}
          </div>
        ) : null}
        {children}
        <div aria-live="polite" className="ops-small">
          {status}
          {busy ? <p>Keep this page open until the upload ends.</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">{actions}</div>
        {inFront}
      </div>
    );
  }
  return (
    <ControlledDialog
      allowClose={handOverClose}
      backdropClassName="portal-entity-modal-backdrop portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-[var(--portal-scrim)]"
      closeDisabled={open && (busy || confirmActive)}
      initialFocus={resolveInitialFocus}
      modal={!confirmActive}
      onOpenChange={ignoreOpenChange}
      open={open}
      outsideDisabled
      popupClassName={`portal-shell portal-dialog motion-reduce-spatial pointer-events-auto relative flex max-h-[90vh] w-full ${SHEET_WIDTH[size]} flex-col overflow-hidden overscroll-contain rounded-xl border border-brand-border bg-white shadow-portal max-sm:fixed max-sm:inset-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:max-w-none max-sm:rounded-none max-sm:border-0`}
      popupRef={popupRef}
      popupRender={<div data-testid="portal-spreadsheet-modal" />}
      triggerless
      viewportClassName={`fixed inset-0 ${PORTAL_Z.importModal} grid place-items-center p-4 sm:p-6`}
    >
      <PortalDialogContents onGone={gone} open={open}>
        <div className="flex shrink-0 items-start justify-between gap-4 border-brand-border border-b bg-white py-4 pr-3 pl-6 max-sm:pr-2 max-sm:pl-4">
          <div className="min-w-0 pt-1">
            <ControlledDialogTitle className="text-pretty font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight tracking-tight">
              {title}
            </ControlledDialogTitle>
            <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
              {subtitle}
            </p>
          </div>
          <Button
            aria-label="Close dialog"
            className="portal-record-icon-btn"
            disabled={busy}
            onClick={close}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 [scrollbar-gutter:stable] max-sm:px-4 max-sm:py-5">
          {error ? (
            <div className="portal-form-alert mb-5" ref={errorRef} role="alert">
              {error}
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-4">{children}</div>
        </div>
        <div className="flex shrink-0 items-center justify-between gap-x-6 gap-y-3 border-brand-border border-t bg-white px-6 py-3 max-sm:flex-col max-sm:items-stretch max-sm:px-4 max-sm:pb-[max(0.75rem,var(--safe-area-inset-bottom))]">
          <div
            aria-live="polite"
            className="min-w-0 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums"
            id={statusId}
          >
            {status}
            {busy ? <p>Keep this page open until the upload ends.</p> : null}
          </div>
          <div className="flex shrink-0 justify-end gap-2 max-sm:grid max-sm:grid-cols-2 max-sm:[&>:nth-child(3)]:col-span-2 max-sm:[&>button]:leading-tight">
            <Button
              className="portal-outline-btn disabled:opacity-60"
              disabled={busy}
              onClick={close}
              type="button"
            >
              Cancel
            </Button>
            {actions}
          </div>
        </div>
      </PortalDialogContents>
      {inFront}
    </ControlledDialog>
  );
}

/** The reader opens this format only; an older `.xls` file has to be saved as it first. */
const IMPORT_ACCEPT = ".xlsx";

export function ImportFileInput({
  fileName,
  isReading,
  label,
  onChange,
}: {
  fileName: string;
  isReading: boolean;
  label: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const inputId = useId();
  return (
    <div className="min-w-0">
      <FileField
        accept={IMPORT_ACCEPT}
        // The input is emptied after each choice so the same file can be chosen again; its own
        // "No file chosen" would contradict the name below.
        className={`portal-file-input mt-2 ${fileName ? "text-transparent!" : ""}`}
        help="An Excel workbook (.xlsx). Save an older .xls file as .xlsx first."
        inputId={inputId}
        label={label}
        onChange={onChange}
      />
      {fileName ? (
        <ul className="mt-2">
          <FileRow meta={isReading ? "Reading the file…" : "Chosen file"} name={fileName}>
            {null}
          </FileRow>
        </ul>
      ) : null}
    </div>
  );
}

/** Figures for the file against the Job Card. A figure that is not known yet is `null`. */
export function ImportSummary({
  isBusy,
  totals,
}: {
  isBusy: boolean;
  totals: [label: string, value: number | null][];
}) {
  return (
    <dl className="col-span-full flex flex-wrap gap-x-10 gap-y-4">
      {totals.map(([label, value]) => (
        <div className="min-w-24" key={label}>
          <dt className="text-[length:var(--portal-meta-size)] text-brand-muted">{label}</dt>
          <dd className="mt-0.5 font-semibold text-brand-dark text-xl tabular-nums">
            {value ?? (isBusy ? "…" : "–")}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const VISIBLE_ISSUES = 8;

/**
 * Rows of the file that staff should look at, each with its sheet, row number and reason. They are
 * not uploaded, unless `uploaded` says that they are.
 */
export function ImportIssueList({
  rows,
  title,
  uploaded = false,
}: {
  rows: SpreadsheetImportIssueRow[];
  title: string;
  uploaded?: boolean;
}) {
  if (rows.length === 0) {
    return null;
  }
  return (
    <section className="col-span-full min-w-0">
      <h3 className="font-medium text-brand-dark text-sm">
        {title}{" "}
        <span className="font-normal text-brand-muted tabular-nums">
          {formatCount(rows.length, "row")}
          {uploaded ? null : ", not uploaded"}
        </span>
      </h3>
      <IssueLines rows={rows.slice(0, VISIBLE_ISSUES)} />
      {rows.length > VISIBLE_ISSUES ? (
        <details>
          <summary className="inline-flex min-h-9 pointer-coarse:min-h-11 cursor-pointer items-center font-medium text-[length:var(--portal-meta-size)] text-citius-blue">
            Show {formatCount(rows.length - VISIBLE_ISSUES, "more row", "more rows")}
          </summary>
          <IssueLines rows={rows.slice(VISIBLE_ISSUES)} />
        </details>
      ) : null}
    </section>
  );
}

function IssueLines({ rows }: { rows: SpreadsheetImportIssueRow[] }) {
  return (
    <ul className="mt-1 text-brand-dark text-sm">
      {rows.map((row) => (
        <li
          className="border-brand-border border-t py-2 first:border-t-0"
          key={String(row.id ?? `${row.sourceSheet}-${row.sourceRowNumber}`)}
        >
          {row.sourceSheet} row {row.sourceRowNumber}: {row.message || row.reason}
        </li>
      ))}
    </ul>
  );
}
