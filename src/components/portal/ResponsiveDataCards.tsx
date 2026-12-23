"use client";

import { type Key, type MouseEvent, memo, type ReactNode } from "react";
import { PortalAttentionNote } from "@/components/portal/PortalAttentionMark";
import { RecordOpener } from "@/components/portal/RecordOpener";
import type {
  PortalGridAttention,
  PortalGridColumn,
  PortalGridMobilePresentation,
} from "@/lib/portal/portalDataGrid";
import {
  focusRecordOpener,
  followRecordOpener,
  opensRecordFromClick,
} from "@/lib/portal/recordRowClick";

interface PortalDataRow {
  id: Key;
}

interface RenderedEntry {
  id: string;
  label: string;
  value: ReactNode;
}

interface MobileActionAreaProps {
  entries: RenderedEntry[];
}

interface GenericMobileCardProps<Row extends PortalDataRow> {
  attention?: PortalGridAttention;
  columns: readonly PortalGridColumn<Row>[];
  row: Row;
}

interface ResponsiveDataCardsProps<Row extends PortalDataRow> {
  appendColumnActions?: boolean;
  columns: readonly PortalGridColumn<Row>[];
  isOpen?: (row: Row) => boolean;
  isSaving?: (row: Row) => boolean;
  isSelected?: (row: Row) => boolean;
  mobileCardRender?: (row: Row) => ReactNode;
  onOpenRow?: (row: Row) => void;
  rowAttention?: (row: Row) => PortalGridAttention | undefined;
  /** The record's own page, for a list whose rows are links. */
  rowHref?: (row: Row) => string;
  rows: readonly Row[];
  rowTitle: (row: Row) => string;
  selectionControl?: (row: Row, selected: boolean) => ReactNode;
}

function isActionColumn<Row>(column: PortalGridColumn<Row>): boolean {
  return column.mobile === "action" || column.kind === "action";
}

function renderedEntries<Row extends PortalDataRow>(
  row: Row,
  columns: readonly PortalGridColumn<Row>[]
): RenderedEntry[] {
  const entries: RenderedEntry[] = [];
  for (const column of columns) {
    const value = column.render(row);
    if (value !== null && value !== undefined && value !== false) {
      entries.push({ id: column.id, label: column.mobileLabel || column.label, value });
    }
  }
  return entries;
}

function MobileActionArea({ entries }: MobileActionAreaProps) {
  if (entries.length === 0) {
    return null;
  }
  return (
    <fieldset className="portal-mobile-card-actions relative mt-3 w-fit max-w-full">
      <legend className="sr-only">Record actions</legend>
      {entries.map((entry) => (
        <div key={entry.id}>{entry.value}</div>
      ))}
    </fieldset>
  );
}

/** The heading or status of a card: the marked column that a screen ranks first. */
function leadingColumn<Row>(
  columns: readonly PortalGridColumn<Row>[],
  presentation: PortalGridMobilePresentation
): PortalGridColumn<Row> | undefined {
  return columns
    .filter((column) => column.mobile === presentation)
    .sort((left, right) => (left.priority ?? 50) - (right.priority ?? 50))[0];
}

function GenericMobileCard<Row extends PortalDataRow>({
  attention,
  columns,
  row,
}: GenericMobileCardProps<Row>) {
  const actionEntries = renderedEntries(row, columns.filter(isActionColumn));
  const entries = renderedEntries(
    row,
    columns.filter((column) => column.mobile !== "hidden" && !isActionColumn(column))
  );
  const leadId = leadingColumn(columns, "primary")?.id;
  const statusId = leadingColumn(columns, "status")?.id;
  const lead = entries.find((entry) => entry.id === leadId) ?? entries[0];
  const status = entries.find((entry) => entry.id === statusId);
  // A fact is written once: by the status in the corner, or else by the note instead of its line.
  const repeats = new Set(attention?.repeats);
  const note = status && repeats.has(status.id) ? undefined : attention;
  const details = entries.filter(
    (entry) => entry !== lead && entry !== status && !(note && repeats.has(entry.id))
  );

  return (
    <article>
      <div className="flex items-start justify-between gap-3">
        {lead ? (
          <div className="relative min-w-0 break-words font-medium text-base text-brand-dark">
            <span className="sr-only">{lead.label}: </span>
            {lead.value}
          </div>
        ) : null}
        {status ? <div className="relative shrink-0">{status.value}</div> : null}
      </div>
      {note ? <PortalAttentionNote attention={note} /> : null}
      {details.length > 0 ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5">
          {details.map((entry) => (
            <div className="relative w-fit min-w-0 max-w-full" key={entry.id}>
              <dt className="text-[length:var(--portal-meta-size)] text-brand-muted">
                {entry.label}
              </dt>
              <dd className="mt-0.5 break-words text-brand-dark text-sm tabular-nums">
                {entry.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <MobileActionArea entries={actionEntries} />
    </article>
  );
}

function DataCard<Row extends PortalDataRow>({
  appendColumnActions,
  columns,
  href,
  mobileCardRender,
  onOpenRow,
  open,
  row,
  rowAttention,
  saving,
  selected,
  selectionControl,
  title,
}: Pick<
  ResponsiveDataCardsProps<Row>,
  | "appendColumnActions"
  | "columns"
  | "mobileCardRender"
  | "onOpenRow"
  | "rowAttention"
  | "selectionControl"
> & {
  href?: string;
  open: boolean;
  row: Row;
  saving: boolean;
  selected: boolean;
  title: string;
}) {
  const attention = rowAttention?.(row);
  const opens = Boolean(href || onOpenRow);
  const openRow = () => onOpenRow?.(row);
  const openFromCard = (event: MouseEvent<HTMLDivElement>) => {
    if (opensRecordFromClick(event)) {
      focusRecordOpener(event.currentTarget);
      if (href) {
        followRecordOpener(event.currentTarget);
      } else {
        openRow();
      }
    }
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a larger target for the opener button inside, which owns the keyboard path.
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: a larger target for the opener button inside, which owns the keyboard path.
    <div
      className={`relative py-4 ${open ? "bg-portal-accent-soft" : "bg-white"} ${opens ? "portal-press-row" : ""} ${saving ? "portal-saving" : ""}`}
      data-attention={attention?.tone}
      onClick={opens ? openFromCard : undefined}
    >
      {opens ? (
        <RecordOpener href={href} id={String(row.id)} label={title} onOpen={openRow} open={open} />
      ) : null}
      <div className={selectionControl ? "flex items-start gap-1" : ""}>
        {selectionControl ? (
          <div className="relative -mt-2.5 -ml-3">{selectionControl(row, selected)}</div>
        ) : null}
        <div className="min-w-0 flex-1">
          {mobileCardRender ? (
            <>
              <div className="relative">{mobileCardRender(row)}</div>
              {attention ? <span className="sr-only">{attention.label}</span> : null}
              <MobileActionArea
                entries={
                  appendColumnActions ? renderedEntries(row, columns.filter(isActionColumn)) : []
                }
              />
            </>
          ) : (
            <GenericMobileCard attention={attention} columns={columns} row={row} />
          )}
        </div>
      </div>
    </div>
  );
}

// SAFETY: memo() keeps the props but drops the type parameter; this puts it back.
const ResponsiveDataCard = memo(DataCard) as typeof DataCard;

export function ResponsiveDataCards<Row extends PortalDataRow>({
  appendColumnActions = true,
  columns,
  isOpen,
  isSaving,
  isSelected,
  mobileCardRender,
  onOpenRow,
  rowAttention,
  rowHref,
  rows,
  rowTitle,
  selectionControl,
}: ResponsiveDataCardsProps<Row>) {
  return (
    // The page head draws the line above the first card.
    <div className="portal-record-cards divide-y divide-brand-border border-brand-border border-b md:hidden">
      {rows.map((row) => (
        <ResponsiveDataCard
          appendColumnActions={appendColumnActions}
          columns={columns}
          href={rowHref?.(row)}
          key={row.id}
          mobileCardRender={mobileCardRender}
          onOpenRow={onOpenRow}
          open={isOpen?.(row) ?? false}
          row={row}
          rowAttention={rowAttention}
          saving={isSaving?.(row) ?? false}
          selected={isSelected?.(row) ?? false}
          selectionControl={selectionControl}
          title={rowTitle(row)}
        />
      ))}
    </div>
  );
}
