"use client";

import { PortalDateInput } from "@/components/portal/PortalDateInput";
import { SelectableDataTableFrame } from "@/components/portal/SelectableDataTableFrame";
import { Select } from "@/components/ui/application-select";
import { formatDaySpan, formatWorkDate, teamStatusFor } from "@/lib/officeCheckIn/presentation";
import { Panel } from "../portalWorkspaceListUi";
import { AttentionLine, ToneBadge } from "./OfficeCheckInParts";
import type { TeamDay, TeamDayRow } from "./officeCheckInTypes";

type Presence = "awaiting" | "in" | "not_in" | "out" | "rejected";

const PRESENCE_WORDS: [Presence, string][] = [
  ["in", "in"],
  ["out", "out"],
  ["awaiting", "awaiting review"],
  ["rejected", "rejected"],
  ["not_in", "not in"],
];

function presenceOf(row: TeamDayRow): Presence {
  const record = row.checkIn;
  if (!record) {
    return "not_in";
  }
  if (record.admission === "pending_review") {
    return "awaiting";
  }
  if (record.admission === "rejected") {
    return "rejected";
  }
  return record.status === "open" ? "in" : "out";
}

/** "3 in · 2 out · 1 awaiting review · 2 not in", counted from the rows on screen. */
function summarize(rows: readonly TeamDayRow[]) {
  const counts = new Map<Presence, number>();
  for (const row of rows) {
    const presence = presenceOf(row);
    counts.set(presence, (counts.get(presence) ?? 0) + 1);
  }
  return PRESENCE_WORDS.flatMap(([presence, words]) => {
    const count = counts.get(presence) ?? 0;
    return count > 0 ? [`${count} ${words}`] : [];
  });
}

/** Each count stays on one line, so a wrap never strands "in" from its number. */
function SummaryText({ parts }: { parts: readonly string[] }) {
  if (parts.length === 0) {
    return "No one to show";
  }
  return parts.map((part, index) => (
    <span className="whitespace-nowrap" key={part}>
      {index > 0 ? " · " : ""}
      {part}
    </span>
  ));
}

/** First in → last out across the day's sessions, plus "2 sessions" when there are more than one. */
function Times({ row }: { row: TeamDayRow }) {
  const count = row.sessions.length;
  return (
    <>
      {formatDaySpan(row.sessions, row.timeZone)}
      {count > 1 ? (
        <span className="ms-2 whitespace-nowrap text-[length:var(--portal-meta-size)] text-brand-muted">
          {count} sessions
        </span>
      ) : null}
    </>
  );
}

function OpenButton({ onOpen, row }: { onOpen: (row: TeamDayRow) => void; row: TeamDayRow }) {
  // Nothing to show or do for someone with no record you can't add to.
  if (!(row.checkIn || row.canReview)) {
    return <span className="text-brand-muted">—</span>;
  }
  const open = () => onOpen(row);
  return (
    <button
      aria-label={`Open ${row.name}`}
      className="portal-quiet-btn"
      onClick={open}
      type="button"
    >
      Open
    </button>
  );
}

function NameCell({ row, showOffice }: { row: TeamDayRow; showOffice: boolean }) {
  return (
    <div className="min-w-0">
      <div className="truncate font-medium text-brand-dark text-sm leading-5" title={row.name}>
        {row.name}
      </div>
      {showOffice && row.officeName ? (
        <div className="truncate text-[length:var(--portal-meta-size)] text-brand-muted leading-4">
          {row.officeName}
        </div>
      ) : null}
    </div>
  );
}

const TABLE = "w-full min-w-xl table-fixed border-separate border-spacing-0 text-sm";
const HEAD = "border-brand-border border-b py-2.5 pe-4 font-medium";
const CELL = "h-12 border-brand-border border-b py-1 pe-4 align-middle group-last/row:border-b-0";

/** The column names. They stay under the page head while the team scrolls. */
function TeamHead() {
  return (
    <thead className="sticky in-data-wide:top-auto top-(--portal-column-names-top) z-20">
      <tr className="bg-white text-[length:var(--portal-meta-size)] text-brand-muted">
        <th className={`${HEAD} w-[42%] text-start`} scope="col">
          Name
        </th>
        <th className={`${HEAD} text-start`} scope="col">
          Status
        </th>
        <th className={`${HEAD} text-end`} scope="col">
          In → out
        </th>
        <th className="w-24 border-brand-border border-b" scope="col">
          <span className="sr-only">Action</span>
        </th>
      </tr>
    </thead>
  );
}

function TeamCards({
  onOpen,
  rows,
  showOffice,
}: {
  onOpen: (row: TeamDayRow) => void;
  rows: readonly TeamDayRow[];
  showOffice: boolean;
}) {
  return (
    <ul className="divide-y divide-brand-border border-brand-border border-y md:hidden">
      {rows.map((row) => {
        const status = teamStatusFor(row.checkIn);
        return (
          <li className="flex items-center gap-3 py-3" key={row.staffId}>
            <div className="grid min-w-0 flex-1 gap-1.5">
              <NameCell row={row} showOffice={showOffice} />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <ToneBadge label={status.label} tone={status.tone} />
                <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                  <Times row={row} />
                </span>
              </div>
            </div>
            <OpenButton onOpen={onOpen} row={row} />
          </li>
        );
      })}
    </ul>
  );
}

function TeamTable({
  onOpen,
  rows,
  showOffice,
}: {
  onOpen: (row: TeamDayRow) => void;
  rows: readonly TeamDayRow[];
  showOffice: boolean;
}) {
  return (
    <SelectableDataTableFrame
      cards={<TeamCards onOpen={onOpen} rows={rows} showOffice={showOffice} />}
      contentKey={String(rows.length)}
      headCopy={<TeamHead />}
      tableClassName={TABLE}
    >
      <table className={TABLE}>
        <TeamHead />
        <tbody>
          {rows.map((row) => {
            const status = teamStatusFor(row.checkIn);
            return (
              <tr className="group/row" key={row.staffId}>
                <td className={CELL}>
                  <NameCell row={row} showOffice={showOffice} />
                </td>
                <td className={CELL}>
                  <ToneBadge label={status.label} tone={status.tone} />
                </td>
                <td className={`${CELL} whitespace-nowrap text-end text-brand-dark tabular-nums`}>
                  <Times row={row} />
                </td>
                <td className={`${CELL} pe-2.5! text-end`}>
                  <OpenButton onOpen={onOpen} row={row} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </SelectableDataTableFrame>
  );
}

export function TeamDayPanel({
  officeId,
  onOfficeChange,
  onOpen,
  onWorkDateChange,
  team,
  today,
  workDate,
}: {
  officeId: string;
  onOfficeChange: (officeId: string) => void;
  onOpen: (row: TeamDayRow) => void;
  onWorkDateChange: (workDate: string) => void;
  team: TeamDay | undefined;
  today: string;
  workDate: string;
}) {
  const rows = team?.rows ?? [];
  const offices = team?.offices ?? [];
  // A chosen office stays visible so it can be cleared, even if the filtered
  // result only names that one office.
  const showOfficeFilter = offices.length > 1 || Boolean(officeId);
  const showOffice = new Set(rows.map((row) => row.officeId)).size > 1;
  const officeOptions = [
    { label: "All offices", value: "" },
    ...offices.map((office) => ({ label: office.name, value: office.id })),
  ];
  const title = workDate === today ? "Team today" : `Team on ${formatWorkDate(workDate)}`;
  const summary = summarize(rows);

  return (
    <Panel
      action={
        <div className="flex w-full gap-2 sm:w-auto">
          <div className="min-w-0 flex-1 sm:w-40 sm:flex-none">
            <PortalDateInput
              aria-label="Date"
              id="office-check-in-team-date"
              name="workDate"
              onChange={onWorkDateChange}
              value={workDate}
            />
          </div>
          {showOfficeFilter ? (
            <div className="min-w-0 flex-1 sm:w-48 sm:flex-none">
              <Select
                aria-label="Office"
                className="portal-input"
                id="office-check-in-team-office"
                onValueChange={onOfficeChange}
                options={officeOptions}
                value={officeId}
              />
            </div>
          ) : null}
        </div>
      }
      subtitle={
        <span className="tabular-nums" role="status">
          {team ? <SummaryText parts={summary} /> : "Loading…"}
        </span>
      }
      title={title}
    >
      {team?.truncated ? (
        <div className="mb-3">
          <AttentionLine>
            This list is incomplete because there are more records than one view can load. Choose an
            office to see everyone.
          </AttentionLine>
        </div>
      ) : null}
      {team && rows.length === 0 ? (
        <p className="border-brand-border border-y py-4 text-brand-muted text-sm">
          No one you oversee matches this date{officeId ? " and office" : ""}.
        </p>
      ) : (
        <TeamTable onOpen={onOpen} rows={rows} showOffice={showOffice} />
      )}
      {team ? (
        <p className="mt-3 text-[length:var(--portal-meta-size)] text-brand-muted">
          A check result is evidence for review, not proof of where someone was.
        </p>
      ) : null}
    </Panel>
  );
}
