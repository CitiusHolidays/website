"use client";

import { type ComponentProps, useState } from "react";
import { PortalPopover } from "@/components/portal/PortalPopover";
import { Button } from "@/components/ui/application-button";
import { CELL_LINK } from "../FirstFileCell";
import type { PortalProposalListRow } from "../portalViewTypes";
import { Missing } from "../queryList/QueryCells";
import { linkedQueryCount, previewQueries } from "./linkedQueryPreview";

/** One query by its code, or a count that opens the codes and clients. */
export function LinkedQueries({ row }: { row: PortalProposalListRow }) {
  const [open, setOpen] = useState(false);
  const queries = previewQueries(row);
  const count = linkedQueryCount(row);
  if (count === 0) {
    return <Missing>None</Missing>;
  }
  if (count === 1 && queries[0]) {
    return <span className="whitespace-nowrap tabular-nums">{queries[0].queryCode}</span>;
  }
  const label = `Queries linked to ${row.proposalCode ?? "this proposal"}`;
  const renderTrigger = (props: ComponentProps<typeof Button>) => (
    <Button {...props} className={`${CELL_LINK} whitespace-nowrap tabular-nums`} type="button">
      {count} queries
    </Button>
  );
  return (
    <PortalPopover
      align="left"
      aria-label={label}
      className="w-[min(20rem,calc(100vw-1rem))] rounded-xl"
      contentClassName="max-h-[inherit] overflow-y-auto px-4 py-2"
      onOpenChange={setOpen}
      open={open}
      trigger={renderTrigger}
    >
      <ul className="divide-y divide-brand-border">
        {queries.map((query) => (
          <li className="py-2 text-sm" key={query.id ?? query.queryCode}>
            <span className="font-medium text-citius-blue tabular-nums">{query.queryCode}</span>
            <span className="block text-[length:var(--portal-meta-size)] text-brand-muted">
              {query.clientName}
            </span>
          </li>
        ))}
        {count > queries.length ? (
          <li className="py-2 text-[length:var(--portal-meta-size)] text-brand-muted">
            {count - queries.length} more, listed in the proposal.
          </li>
        ) : null}
      </ul>
    </PortalPopover>
  );
}
