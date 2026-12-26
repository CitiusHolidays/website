import { useId, useRef } from "react";
import { Button } from "@/components/ui/application-button";
import { Checkbox } from "@/components/ui/application-checkbox";
import { formatCount } from "@/lib/countMessage";
import type { PassengerExportPassportCounts } from "@/lib/portal/passengerExportContract";
import type { ExportLine } from "./passengerExportWords";
import { ImportSummary } from "./spreadsheetModalShell";
import type { PassengerExportCountState } from "./usePassengerExportCounts";

function figuresOf(
  counts: PassengerExportPassportCounts | null
): [label: string, value: number | null][] {
  return [
    [counts?.complete === false ? "Guests counted" : "Guests", counts?.total ?? null],
    ["Verified", counts?.verified ?? null],
    ["Not checked", counts?.notChecked ?? null],
    ["Correction required", counts?.correctionRequired ?? null],
    ["No passport", counts?.noPassport ?? null],
    ["Expired or too close to travel", counts?.expiredOrTooClose ?? null],
  ];
}

function countMessage(state: Exclude<PassengerExportCountState, { status: "none" }>) {
  if (state.status === "loading") {
    return "Counting the passports…";
  }
  if (state.status === "failed") {
    return "The passport counts are unavailable. You can still generate the spreadsheet.";
  }
  const { complete, total } = state.counts;
  if (!complete) {
    return `Only the first ${formatCount(total, "guest")} were counted. The Job Card has more.`;
  }
  return total === 0 ? "This Job Card has no guests, so the spreadsheet will list nobody." : "";
}

/** How ready the chosen Job Card's passports are. A count that did not arrive is never shown as 0. */
export function PassengerExportCounts({
  onRetry,
  state,
}: {
  onRetry: () => void;
  state: PassengerExportCountState;
}) {
  const headingId = useId();
  const regionRef = useRef<HTMLElement>(null);
  if (state.status === "none") {
    return null;
  }
  const isLoading = state.status === "loading";
  const counts = state.status === "ready" ? state.counts : null;
  const isEmpty = Boolean(counts?.complete && counts.total === 0);
  const message = countMessage(state);
  const handleRetry = () => {
    // The button leaves with the failure, so the focus moves to what it brings back.
    regionRef.current?.focus();
    onRetry();
  };
  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 rounded-sm focus-visible:outline-2 focus-visible:outline-citius-blue"
      ref={regionRef}
      tabIndex={-1}
    >
      <h3 className="font-medium text-brand-dark text-sm" id={headingId}>
        Passports on this Job Card
      </h3>
      {state.status === "failed" || isEmpty ? null : (
        <div className="mt-2">
          <ImportSummary isBusy={isLoading} totals={figuresOf(counts)} />
        </div>
      )}
      <p
        aria-live="polite"
        className={isLoading ? "sr-only" : "mt-2 text-brand-dark text-sm empty:mt-0"}
      >
        {message}
      </p>
      {state.status === "failed" ? (
        <Button className="portal-small-btn mt-2 bg-white" onClick={handleRetry} type="button">
          Try again
        </Button>
      ) : null}
    </section>
  );
}

/** The passport choice, with what it means for this sheet; only the meaning for a sheet without one. */
export function PassengerExportContent({
  hasChoice,
  line,
  onChoose,
  verifiedPassportsOnly,
}: {
  hasChoice: boolean;
  line: ExportLine;
  onChoose: (verifiedPassportsOnly: boolean) => void;
  verifiedPassportsOnly: boolean;
}) {
  const lineId = useId();
  return (
    <div className="min-w-0">
      {hasChoice ? (
        <Checkbox
          aria-describedby={lineId}
          checked={verifiedPassportsOnly}
          className="min-h-11 gap-3 text-brand-dark text-sm"
          onCheckedChange={onChoose}
        >
          Verified passports only
        </Checkbox>
      ) : null}
      <p
        aria-live="polite"
        className={
          line.attention
            ? "rounded-md bg-portal-attention-soft px-3 py-2 text-portal-attention text-sm"
            : "text-[length:var(--portal-meta-size)] text-brand-muted"
        }
        id={lineId}
      >
        {line.text}
      </p>
    </div>
  );
}
