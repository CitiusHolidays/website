// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useState } from "react";
import { formatDisplayDate } from "@/lib/formatDate";
import { mapMutationError } from "@/lib/portal/runMutation";
import { PlanDialog } from "../day-plan/PlanDialog";
import { counted } from "./checklistWords";
import { itemChanges, orderChanged } from "./itemEdits";
import type { ItemDesk } from "./useItemDesk";

function whoReads(travelling: number | null) {
  if (travelling === null) {
    return "Everyone travelling reads it in the app straight away.";
  }
  return travelling === 0
    ? "Nobody travels on this trip yet. People read it once they are added."
    : `${counted(travelling, "traveller")} ${travelling === 1 ? "reads" : "read"} it in the app straight away.`;
}

/** The last look before travellers read the list: who, and what is different for them. */
export function PublishQuestion({
  desk,
  onClose,
  onDone,
  open,
  travelling,
}: {
  desk: ItemDesk;
  onClose: () => void;
  onDone: () => void;
  open: boolean;
  /** Null while it is not known. */
  travelling: number | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const { items, published, saving } = desk;
  const changes = published ? itemChanges(published, items, formatDisplayDate) : null;
  const moved = published ? orderChanged(published, items) : false;
  const publish = async () => {
    setError(null);
    try {
      await desk.publish();
      onDone();
    } catch (cause) {
      setError(mapMutationError(cause, "Not published. Try again."));
    }
  };
  return (
    <PlanDialog
      busy={saving}
      closeLabel="Keep editing"
      error={error}
      help={whoReads(travelling)}
      onClose={() => {
        setError(null);
        onClose();
      }}
      onSubmit={publish}
      open={open}
      submitLabel="Publish"
      title="Publish this checklist?"
    >
      {changes ? (
        <ul className="divide-y divide-brand-border text-sm">
          {changes.map(({ id, lines, title }) => (
            <li className="py-3 first:pt-0" key={id}>
              <p className="font-medium text-brand-dark [overflow-wrap:anywhere]">{title}</p>
              {lines.map((line) => (
                <p
                  className="mt-0.5 text-pretty text-brand-muted [overflow-wrap:anywhere]"
                  key={line}
                >
                  {line}
                </p>
              ))}
            </li>
          ))}
          {moved ? <li className="py-3 text-brand-dark first:pt-0">The order changed.</li> : null}
        </ul>
      ) : (
        <p className="text-brand-dark text-sm">The first list: {counted(items.length, "item")}.</p>
      )}
    </PlanDialog>
  );
}
