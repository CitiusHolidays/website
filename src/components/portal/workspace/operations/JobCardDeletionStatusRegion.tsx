// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes the line handlers.
"use client";

import { CircleAlert, CircleCheck, Hourglass, X } from "lucide-react";
import { type RefObject, useRef } from "react";
import {
  formatJobCardDeletionCount,
  humanizeJobCardDeletionStage,
} from "@/lib/portal/jobCardDeletionPresentation";
import { usePortalColumnChoices } from "@/lib/portal/portalColumnChoices";
import type { PortalJobCardDeletionOperation } from "../portalViewTypes";

const MAX_VISIBLE_OPERATIONS = 3;

/** Work under way is quiet, a finished cleanup is green, and one that needs an admin is red. */
function statusIcon({ stalled, status }: PortalJobCardDeletionOperation) {
  if (status === "complete") {
    return <CircleCheck aria-hidden className="mt-0.5 shrink-0 text-portal-success" size={16} />;
  }
  if (status === "failed") {
    return <CircleAlert aria-hidden className="mt-0.5 shrink-0 text-portal-danger" size={16} />;
  }
  return (
    <Hourglass
      aria-hidden
      className={`mt-0.5 shrink-0 ${stalled ? "text-portal-attention" : "text-brand-muted"}`}
      size={16}
    />
  );
}

function operationMessage(operation: PortalJobCardDeletionOperation) {
  const stageLabel = humanizeJobCardDeletionStage(operation.stage);
  const deletedLabel = formatJobCardDeletionCount(operation.deletedCount);

  if (operation.status === "running") {
    if (operation.stalled) {
      return (
        <>
          Deletion for <span className="font-semibold text-brand-dark">{operation.jobCode}</span>{" "}
          has not advanced recently. {deletedLabel}. Contact an admin to retry the cleanup safely.
        </>
      );
    }
    return (
      <>
        Deletion for <span className="font-semibold text-brand-dark">{operation.jobCode}</span>{" "}
        continues safely in the background. Currently cleaning {stageLabel.toLowerCase()} (
        {deletedLabel}).
      </>
    );
  }

  if (operation.status === "complete") {
    return (
      <>
        Cleanup for <span className="font-semibold text-brand-dark">{operation.jobCode}</span>{" "}
        finished. {deletedLabel}.
      </>
    );
  }

  return (
    <>
      Cleanup for <span className="font-semibold text-brand-dark">{operation.jobCode}</span>{" "}
      stopped.
      {operation.failureSummary ? (
        <>
          {" "}
          <span className="font-medium">{operation.failureSummary}</span>
        </>
      ) : null}{" "}
      Contact an admin to retry the cleanup safely.
    </>
  );
}

/** The finished cleanups this person closed in this browser. A cleanup that needs someone stays. */
function useClosedCleanups(operations: readonly PortalJobCardDeletionOperation[]) {
  const { choices, choose } = usePortalColumnChoices("job-card-cleanups");
  return {
    close: (id: string) => choose(id, false),
    shown: operations.filter(({ id, status }) => status !== "complete" || choices[id] !== false),
  };
}

/** `focusAfter` takes the focus when the last line that can be closed is gone. */
export function JobCardDeletionStatusRegion({
  focusAfter,
  operations = [],
}: {
  focusAfter: RefObject<HTMLElement | null>;
  operations?: PortalJobCardDeletionOperation[];
}) {
  const closeButtons = useRef(new Map<string, HTMLButtonElement>());
  const { close, shown } = useClosedCleanups(operations);
  const visible = shown.slice(0, MAX_VISIBLE_OPERATIONS);
  if (!visible.length) {
    return null;
  }

  const closeLine = (id: string) => {
    const closable = visible.filter(({ status }) => status === "complete");
    const at = closable.findIndex((operation) => operation.id === id);
    const next = closable[at + 1] ?? closable[at - 1];
    // Moved before the line goes, so the focus never falls to the page.
    (next ? closeButtons.current.get(next.id) : focusAfter.current)?.focus({ preventScroll: true });
    close(id);
  };

  return (
    <section
      aria-label="Job card deletion progress"
      className="mb-4 divide-y divide-brand-border border-brand-border border-b text-brand-dark text-sm"
    >
      {visible.map((operation) => (
        <div
          className="flex items-start justify-between gap-3 pb-3 [&:not(:first-child)]:pt-3"
          key={operation.id}
        >
          <div
            aria-live={operation.status === "running" ? "polite" : undefined}
            className="flex min-w-0 items-start gap-2"
            role="status"
          >
            {statusIcon(operation)}
            <p className="min-w-0">{operationMessage(operation)}</p>
          </div>
          {operation.status === "complete" ? (
            <button
              aria-label={`Close: cleanup for ${operation.jobCode} finished`}
              className="-my-1 pointer-coarse:-my-3 grid pointer-coarse:size-11 size-7 shrink-0 cursor-pointer place-items-center rounded-md text-brand-muted hover:text-citius-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue"
              onClick={() => closeLine(operation.id)}
              ref={(node) => {
                if (node) {
                  closeButtons.current.set(operation.id, node);
                } else {
                  closeButtons.current.delete(operation.id);
                }
              }}
              title="Close"
              type="button"
            >
              <X aria-hidden size={16} />
            </button>
          ) : null}
        </div>
      ))}
    </section>
  );
}
