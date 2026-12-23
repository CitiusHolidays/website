"use client";

import { type RecordAction, RecordActionButton } from "@/components/portal/record/RecordDocument";
import { type SaveState, SaveText } from "../../SaveText";

/**
 * Saving a moved point, along the bottom of the screen. In a head of two rows these would push the
 * photo down from under the finger that has just taken the point.
 */
export function PointBar({
  onSave,
  onUndo,
  save,
}: {
  onSave: RecordAction["onSelect"];
  onUndo: () => void;
  save?: SaveState;
}) {
  /** Where the buttons take the whole width, only what went wrong needs words. */
  const trouble = save?.kind === "failed" || save?.kind === "offline";
  return (
    <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-brand-border border-t bg-white py-3 starting:opacity-0 transition-opacity duration-(--portal-t-state) lg:bottom-(--portal-panel-inset)">
      <p
        className={`min-w-0 flex-1 basis-40 text-[length:var(--portal-meta-size)] text-brand-muted ${trouble ? "@max-lg/part:basis-full" : "@max-lg/part:hidden"}`}
      >
        {save ? <SaveText save={save} /> : null}
      </p>
      <div className="flex @max-lg/part:flex-1 gap-2 @max-lg/part:*:flex-1 *:whitespace-nowrap">
        <RecordActionButton action={{ id: "undo", label: "Undo", onSelect: onUndo }} second />
        <RecordActionButton
          action={{
            id: "save",
            label: "Save the point",
            onSelect: onSave,
            pendingLabel: "Saving…",
          }}
        />
      </div>
    </div>
  );
}
