// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import {
  type RecoveryKind,
  readsOnePersonsEmail,
  recoveryKindsFor,
} from "@convex/crm/recoveryKinds";
import { useRouter, useSearchParams } from "next/navigation";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PortalPageMessage } from "@/components/portal/PortalPageMessage";
import { PortalSelectFilter } from "@/components/portal/PortalSelectFilter";
import { Button } from "@/components/ui/application-button";
import { RecoveryLoadingPanes, RecoveryPanes } from "./RecoveryPanes";
import { allClearWords, KIND_LABELS, kindLabel, nothingWords } from "./recoveryWords";
import { useRecoveryList, useRetry, useStuckKinds } from "./useRecovery";

function RecoveryOfKind({ everyones, kind }: { everyones: boolean; kind: RecoveryKind }) {
  const { canLookBack, lookBack, looking, rows } = useRecoveryList(kind);
  const { busyId, press } = useRetry();
  const more =
    canLookBack || looking ? (
      <div className="flex justify-center py-3">
        <Button
          aria-busy={looking || undefined}
          className="portal-small-btn"
          disabled={looking}
          focusableWhenDisabled
          onClick={lookBack}
          type="button"
        >
          {looking ? "Looking…" : "Look further back"}
        </Button>
      </div>
    ) : null;
  return (
    <section aria-busy={rows ? undefined : true} aria-label={KIND_LABELS[kind]}>
      <p className="sr-only" role="status">
        {rows ? `${rows.length} stuck` : "Loading"}
      </p>
      {rows ? null : <RecoveryLoadingPanes />}
      {rows && rows.length > 0 ? (
        <RecoveryPanes busyId={busyId} more={more} onRetry={press} rows={rows} />
      ) : null}
      {rows?.length === 0 ? (
        <div className="py-10 text-center text-brand-muted text-sm">
          <p>
            {canLookBack
              ? "Nothing recent you can see here is stuck."
              : nothingWords(kind, everyones)}
          </p>
          {more}
        </div>
      ) : null}
    </section>
  );
}

const ALL_KINDS = "all";

/** One page for work that got stuck: one choice of kind, one list, and the retry each kind has. */
export default function RecoveryWorkspace() {
  const access = usePortalServerAccess();
  const kinds = recoveryKindsFor(access);
  return kinds.length > 0 ? (
    <StuckWork everyones={readsOnePersonsEmail(access)} kinds={kinds} />
  ) : (
    <PortalPageMessage
      body="It shows imports, exports, email and other work that you can start or retry yourself."
      heading="h1"
      title="Recovery is not open to you"
    />
  );
}

function StuckWork({
  everyones,
  kinds,
}: {
  /** They also read about email to one other person. */
  everyones: boolean;
  kinds: readonly RecoveryKind[];
}) {
  const router = useRouter();
  const asked = useSearchParams().get("kind");
  const { counts, first } = useStuckKinds();
  const kind = kinds.find((one) => one === asked) ?? first;
  return (
    <>
      <h1 className="sr-only">Recovery</h1>
      <div className="portal-list-head -mt-3 mb-2 grid gap-3 border-brand-border border-b bg-white py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="min-w-0">
          <h2 className="portal-page-title font-heading font-semibold text-brand-dark">Recovery</h2>
          <p className="mt-1 text-pretty text-brand-muted text-sm">
            Work that stopped before it was done, why, and what to do.
          </p>
        </div>
        <PortalSelectFilter
          className="w-full sm:w-56"
          id="recovery-kind"
          label="Kind of work"
          onChange={(next: string) =>
            router.replace(
              next === ALL_KINDS
                ? window.location.pathname
                : `${window.location.pathname}?kind=${encodeURIComponent(next)}`,
              { scroll: false }
            )
          }
          options={[
            ...(kind ? [] : [{ label: "All kinds", value: ALL_KINDS }]),
            ...kinds.map((value) => ({ label: kindLabel(value, counts), value })),
          ]}
          value={kind ?? ALL_KINDS}
        />
      </div>
      {kind ? <RecoveryOfKind everyones={everyones} key={kind} kind={kind} /> : null}
      {kind === undefined ? (
        <section aria-busy aria-label="Recovery">
          <p className="sr-only" role="status">
            Loading
          </p>
          <RecoveryLoadingPanes />
        </section>
      ) : null}
      {kind === null && counts ? (
        <p className="py-10 text-center text-brand-muted text-sm" role="status">
          {allClearWords(counts, everyones)}
        </p>
      ) : null}
    </>
  );
}
