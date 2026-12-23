"use client";

import { ChevronDown } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { PortalPopover } from "@/components/portal/PortalPopover";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { Button } from "@/components/ui/application-button";
import type { PortalContractingTeamRow } from "../portalViewTypes";

/**
 * Who the head can assign to, and how many of the listed queries each one has. The list loads in
 * parts, so the line under the title says what was counted.
 */
export function ContractingTeam({
  listedCount,
  team,
}: {
  listedCount: number;
  team: readonly PortalContractingTeamRow[];
}) {
  const [open, setOpen] = useState(false);
  const { moreToLoad = false } = usePortalFilterActions();
  const renderTrigger = (props: ComponentProps<typeof Button>) => (
    <Button
      {...props}
      className="portal-toolbar-btn border border-brand-border bg-white text-brand-dark hover:border-citius-blue"
      type="button"
    >
      <span className="max-sm:capitalize">
        <span className="max-sm:sr-only">Contracting </span>team
      </span>
      <span className="text-brand-muted tabular-nums">{team.length}</span>
      <ChevronDown aria-hidden size={14} />
    </Button>
  );
  return (
    <PortalPopover
      align="right"
      aria-label="Contracting team"
      className="w-[min(26rem,calc(100vw-1rem))] rounded-xl"
      contentClassName="max-h-[inherit] overflow-y-auto p-4"
      onOpenChange={setOpen}
      open={open}
      trigger={renderTrigger}
    >
      {team.length > 0 ? (
        <>
          <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
            Active queries, counted in the {listedCount} {moreToLoad ? "loaded so far" : "listed"}.
          </p>
          <ul className="mt-2 divide-y divide-brand-border">
            {team.map((member) => (
              <li className="flex items-center justify-between gap-4 py-2.5" key={member.id}>
                <div className="min-w-0">
                  <div className="font-medium text-brand-dark text-sm">{member.name}</div>
                  <div className="break-words text-[length:var(--portal-meta-size)] text-brand-muted">
                    {[member.location, member.email].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <span className="shrink-0 text-right text-brand-dark text-sm tabular-nums">
                  {member.activeQueries}
                  <span className="sr-only"> active queries</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-brand-muted text-sm">No contracting staff in the directory yet.</p>
      )}
    </PortalPopover>
  );
}
