"use client";

import { type RecordAction, RecordActionButton } from "@/components/portal/record/RecordDocument";
import { type SaveState, SaveText } from "../../SaveText";

/** Saving and publishing along the bottom, where a long list has scrolled the page's head away. */
export function ItemsBar({
  main,
  save,
  second,
}: {
  main: RecordAction | null;
  save?: SaveState;
  second: RecordAction | null;
}) {
  /** Where two buttons take the whole width, only what went wrong needs words. */
  const said = save?.kind === "failed" || save?.kind === "offline" || save?.kind === "saved";
  if (!(main || second)) {
    return null;
  }
  return (
    <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-brand-border border-t bg-white py-3 lg:bottom-(--portal-panel-inset)">
      <p
        className={`min-w-0 flex-1 basis-40 text-[length:var(--portal-meta-size)] text-brand-muted ${said ? "@max-lg/part:basis-full" : "@max-lg/part:hidden"}`}
      >
        {save ? <SaveText save={save} /> : null}
      </p>
      <div className="flex @max-lg/part:flex-1 gap-2 @max-lg/part:*:flex-1 *:whitespace-nowrap">
        {second ? <RecordActionButton action={second} second /> : null}
        {main ? <RecordActionButton action={main} /> : null}
      </div>
    </div>
  );
}
