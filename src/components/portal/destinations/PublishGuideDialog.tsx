// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { visaDay } from "@convex/lib/visaGuidance";
import { useState } from "react";
import { mapMutationError } from "@/lib/portal/runMutation";
import { PartNotice } from "../travellerApp/PartNotice";
import { PlanDialog } from "../travellerApp/parts/day-plan/PlanDialog";
import { listed, type TripFigures, tripsLabel } from "./destinationWords";
import { type GuideText, publishChanges, readableContent, visaNeedsCheck } from "./guideText";

/** How many trips the text goes to. */
function readBy(trips: TripFigures) {
  if (trips.tripCount === 0) {
    return "No trip uses this page yet. Its travellers read it once a Job Card chooses it.";
  }
  return `Travellers on ${tripsLabel(trips)} read it straight away.`;
}

function Changes({ draft, published }: { draft: GuideText; published: GuideText | null }) {
  if (!published) {
    const { intro, sections, visa } = readableContent(draft);
    const parts = [
      ...(intro ? ["Introduction"] : []),
      ...(visa ? ["Visa"] : []),
      ...sections.map(({ title }) => title),
    ];
    return (
      <p className="wrap-anywhere text-pretty text-brand-dark text-sm">
        Travellers read nothing of this page now. They get: {listed(parts)}.
      </p>
    );
  }
  const { added, changed, gone, office } = publishChanges(published, draft);
  const lines = [
    { label: "Changed", parts: changed },
    { label: "New", parts: added },
    { label: "No longer there", parts: gone },
    { label: "Only for the office", parts: office },
  ].filter(({ parts }) => parts.length > 0);
  return (
    <dl className="grid gap-2 text-sm">
      {lines.map(({ label, parts }) => (
        <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3" key={label}>
          <dt className="text-brand-muted">{label}</dt>
          <dd className="wrap-anywhere text-brand-dark">{listed(parts)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The visa words travellers get were not there when its day was put in. It asks, and stops nobody. */
function CheckNotice({ visa }: { visa: GuideText["visa"] }) {
  return visaNeedsCheck(visa) ? (
    <div className="mt-4">
      <PartNotice title="The Visa text changed after the check">
        Travellers will read it as last checked {visaDay(visa.checkedOn)}. Was it checked with the
        embassy again? Then go back and type in that day.
      </PartNotice>
    </div>
  ) : null;
}

/** What stands in the way, before anyone presses the button. */
function whyNot(draft: GuideText, changes: number | null, waiting: boolean) {
  if (waiting) {
    return "The last changes are not saved yet. Close this to see why.";
  }
  const { intro, sections, visa } = readableContent(draft);
  if (!(intro || sections.length > 0 || visa)) {
    return "Write an introduction or a section first.";
  }
  return changes === 0 ? "Nothing here differs from what travellers read." : null;
}

/** The last look before travellers read it: what changes, and how many trips it goes to. */
export function PublishGuideDialog({
  draft: written,
  name,
  onClose,
  onPublish,
  open,
  published: read,
  trips,
  waiting,
}: {
  draft: GuideText;
  name: string;
  onClose: () => void;
  onPublish: () => Promise<void>;
  open: boolean;
  /** What travellers read now. */
  published: GuideText | null;
  trips: TripFigures;
  /** Something on screen could not be saved. */
  waiting: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What was agreed to. Once it is published the two are the same, and there would be nothing to say. */
  const [agreed, setAgreed] = useState<{ draft: GuideText; published: GuideText | null } | null>(
    null
  );
  const { draft, published } = agreed ?? { draft: written, published: read };
  const changes = published ? Object.values(publishChanges(published, draft)).flat().length : null;
  const problem = whyNot(draft, changes, waiting && !agreed);
  const publish = async () => {
    setBusy(true);
    setAgreed({ draft, published });
    setError(null);
    try {
      await onPublish();
    } catch (refused) {
      setError(mapMutationError(refused, "Not published. Try again."));
    }
    setBusy(false);
    setAgreed(null);
  };
  const again = published !== null;
  return (
    <PlanDialog
      busy={busy}
      closeLabel="Keep editing"
      error={error}
      help={readBy(trips)}
      onClose={() => {
        setError(null);
        onClose();
      }}
      onSubmit={publish}
      open={open}
      submitDisabled={problem !== null}
      submitLabel={again ? "Publish again" : "Publish"}
      title={again ? `Publish ${name} again?` : `Publish ${name}?`}
    >
      {problem ? (
        <PartNotice title={problem} />
      ) : (
        <>
          <Changes draft={draft} published={published} />
          <CheckNotice visa={draft.visa} />
        </>
      )}
    </PlanDialog>
  );
}
