// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { assertPublishable } from "@convex/lib/dayPlan";
import { useState } from "react";
import { Textarea } from "@/components/portal/PortalModalForm";
import { useSideBySideFrame } from "@/components/portal/shell/usePortalViewport";
import { mapMutationError } from "@/lib/portal/runMutation";
import { PartNotice } from "../../PartNotice";
import { PlanChanges } from "./PlanChanges";
import { PlanDialog } from "./PlanDialog";
import type { ServerPlan } from "./planDesk";
import { countStops, planDays } from "./planEdits";
import { keepTheirOwn, plural, readersOf } from "./planWords";
import type { ShownPlan } from "./shownPlan";

const NOTE_LIMIT = 300;

/** What the server would refuse, before anyone presses the button. */
function whyNot({ changes, plan }: ShownPlan) {
  try {
    assertPublishable(planDays(plan));
  } catch (error) {
    return mapMutationError(error, "This plan is not ready.");
  }
  return changes?.length === 0 ? "Nothing in this draft differs from what travellers read." : null;
}

function whoReads(server: ServerPlan, plans: readonly ServerPlan[]) {
  const count = server.travelBatchId ? server.travellerCount : server.readerCount;
  return count === 0
    ? "Nobody travels on this plan yet. People read it once they are added."
    : `${readersOf(server, plans)} ${count === 1 ? "reads" : "read"} it straight away.`;
}

function WhatChanged({ shown }: { shown: ShownPlan }) {
  const table = useSideBySideFrame();
  const { changes, plan, text } = shown;
  if (changes) {
    return changes.length > 0 ? <PlanChanges changes={changes} table={table} /> : null;
  }
  const size = `${plural(plan.days.length, "day")} and ${plural(countStops(plan.days), "stop")}`;
  return (
    <p className="text-brand-dark text-sm">
      {text === null
        ? `The first version: ${size}.`
        : `The text travellers read now is replaced by ${size}.`}
    </p>
  );
}

/** The last look before travellers read it: what changed, who reads it and what they are told. */
export function PublishDialog({
  note,
  onClose,
  onNote,
  onPublish,
  open,
  plans,
  shown,
}: {
  /** Kept outside, so closing the dialog to correct a stop does not lose it. */
  note: string;
  onClose: () => void;
  onNote: (note: string) => void;
  onPublish: (note: string) => Promise<void>;
  open: boolean;
  plans: readonly ServerPlan[];
  shown: ShownPlan;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { lastVersion } = shown.server;
  const version = lastVersion + 1;
  const problem = whyNot(shown);
  const { length } = note.trim();

  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      await onPublish(note.trim());
    } catch (refused) {
      setError(mapMutationError(refused, "Not published. Try again."));
    }
    setBusy(false);
  };

  return (
    <PlanDialog
      busy={busy}
      closeLabel="Keep editing"
      error={error}
      help={`${whoReads(shown.server, plans)} ${keepTheirOwn(shown.server, plans)}`}
      onClose={() => {
        setError(null);
        onClose();
      }}
      onSubmit={publish}
      open={open}
      submitDisabled={problem !== null}
      submitLabel={`Publish version ${version}`}
      title={`Publish version ${version}?`}
      wide
    >
      <div className="grid gap-5">
        {problem ? <PartNotice title={problem} /> : null}
        <WhatChanged shown={shown} />
        {shown.draftText ? (
          <p className="text-brand-dark text-sm">
            This draft's old text, from before day plans, goes for good when you publish. The days
            replace it.
          </p>
        ) : null}
        {lastVersion > 0 ? (
          <Textarea
            data-field-label="what changed, for travellers"
            error={length > NOTE_LIMIT ? `Keep this under ${NOTE_LIMIT} characters` : ""}
            help={`${length} of ${NOTE_LIMIT} characters. They read this above the plan.`}
            label="Tell travellers what changed"
            onChange={onNote}
            required
            rows={3}
            value={note}
          />
        ) : null}
      </div>
    </PlanDialog>
  );
}
