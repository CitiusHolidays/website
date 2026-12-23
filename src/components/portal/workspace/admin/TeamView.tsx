"use client";

import { Mail, Phone } from "lucide-react";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { PortalTeamDirectoryRow, TeamViewProps } from "../portalViewTypes";

type TeamRow = PortalTeamDirectoryRow;

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

const CONTACT_LINK =
  "inline-flex min-h-9 max-w-full items-center gap-1.5 text-citius-blue underline-offset-4 hover:underline focus-visible:underline";

function roleLabel(row: TeamRow) {
  return row.roles.join(", ");
}

/** Function falls back to the roles list on the server; showing that copy twice adds nothing. */
function functionLabel(row: TeamRow) {
  const value = row.function?.trim() ?? "";
  return value && value !== roleLabel(row) ? value : null;
}

function telHref(mobile: string) {
  return `tel:${mobile.replace(/[^\d+]/g, "")}`;
}

function emailLink(row: TeamRow) {
  return row.email ? (
    <a
      aria-label={`Email ${row.name} at ${row.email}`}
      className={CONTACT_LINK}
      href={`mailto:${row.email}`}
      title={row.email}
    >
      <span className="min-w-0 truncate">{row.email}</span>
    </a>
  ) : null;
}

function mobileLink(row: TeamRow) {
  return row.mobile ? (
    <a
      aria-label={`Call ${row.name} on ${row.mobile}`}
      className={`${CONTACT_LINK} whitespace-nowrap tabular-nums`}
      href={telHref(row.mobile)}
    >
      {row.mobile}
    </a>
  ) : null;
}

function PersonName({ row }: { row: TeamRow }) {
  return (
    <span className={row.isCurrentUser ? "text-citius-blue" : undefined}>
      {row.name}
      {row.isCurrentUser ? <span className="font-normal text-brand-muted"> (you)</span> : null}
    </span>
  );
}

/** Reaching someone is what the directory is for on a phone, so the card is a full address and number to tap. */
function TeamMemberCard({ row }: { row: TeamRow }) {
  // A role often has the department's name; saying it once is enough.
  const details = [...new Set([roleLabel(row), row.department, row.location])]
    .filter(Boolean)
    .join(" · ");
  return (
    <article className="min-w-0">
      <p className="font-medium text-base">
        <PersonName row={row} />
      </p>
      {details ? <p className="mt-0.5 text-brand-muted text-sm">{details}</p> : null}
      {row.email || row.mobile ? (
        <p className="mt-1 flex flex-wrap gap-x-5 text-sm">
          {row.mobile ? (
            <a
              aria-label={`Call ${row.name} on ${row.mobile}`}
              className={`${CONTACT_LINK} min-h-11 whitespace-nowrap tabular-nums`}
              href={telHref(row.mobile)}
            >
              <Phone aria-hidden className="shrink-0" size={14} />
              {row.mobile}
            </a>
          ) : null}
          {row.email ? (
            <a
              aria-label={`Email ${row.name} at ${row.email}`}
              className={`${CONTACT_LINK} min-h-11 min-w-0`}
              href={`mailto:${row.email}`}
            >
              <Mail aria-hidden className="shrink-0" size={14} />
              <span className="min-w-0 truncate">{row.email}</span>
            </a>
          ) : null}
        </p>
      ) : null}
    </article>
  );
}

const renderTeamMemberCard = (row: TeamRow) => <TeamMemberCard row={row} />;

/** One fact to a column. A fact that is not there is null: a dash in the table. */
const TEAM_COLUMNS: PortalGridColumn<TeamRow>[] = [
  {
    cellClassName: "font-medium",
    id: "name",
    kind: "identity",
    label: "Name",
    maxWidth: 190,
    render: (row) => <PersonName row={row} />,
    sortValue: (row) => row.name,
  },
  {
    hideable: true,
    id: "role",
    label: "Role",
    render: (row) => roleLabel(row) || null,
    sortValue: roleLabel,
    width: 116,
  },
  {
    hideable: true,
    id: "department",
    label: "Department",
    render: (row) => row.department || null,
    sortValue: (row) => row.department || "",
    width: 100,
  },
  {
    hideable: true,
    id: "location",
    label: "Location",
    render: (row) => row.location || null,
    sortValue: (row) => row.location || "",
  },
  {
    id: "email",
    label: "Email",
    maxWidth: 280,
    render: (row) => emailLink(row),
    sortValue: (row) => row.email || "",
  },
  {
    id: "mobile",
    label: "Mobile",
    render: (row) => mobileLink(row),
  },
  {
    hideable: true,
    id: "function",
    label: "Function",
    render: functionLabel,
    sortValue: (row) => functionLabel(row) ?? "",
    width: 130,
  },
];

const personLabel = (row: TeamRow) => row.name;

export function TeamView({ filtersActive = false, rows }: TeamViewProps) {
  return (
    <SelectableDataTable
      columns={TEAM_COLUMNS}
      columnsId="team"
      compact
      empty="No active staff records."
      filtersActive={filtersActive}
      loadingRows={LOADING_ROWS}
      mobileCardRender={renderTeamMemberCard}
      rowLabel={personLabel}
      rows={rows}
    />
  );
}
