"use client";

import { stageFill } from "./stageFill";
import { type StageTotals, stageCount, unavailableTotalsNote } from "./stageTotals";

interface StageBarProps {
  className?: string;
  label: string;
  /** Called with the stage, or with an empty string when the picked stage is pressed again. */
  onSelect: (stage: string) => void;
  selected: string;
  stages: readonly string[];
  totals: StageTotals | undefined;
  /** Set while another filter is on: the totals count every Query, so they would mislead. */
  totalsHidden?: boolean;
}

function Proportions({
  selected,
  stages,
  totals,
}: Pick<StageBarProps, "selected" | "stages" | "totals">) {
  const parts = stages.flatMap((stage) => {
    const { weight = 0 } = stageCount(totals, stage);
    return weight > 0 ? [{ stage, weight }] : [];
  });
  return (
    <div aria-hidden className="flex h-1.5 min-w-0 flex-1 gap-0.5 overflow-hidden rounded-full">
      {parts.length === 0 ? <span className="flex-1 bg-brand-light" /> : null}
      {parts.map(({ stage, weight }) => (
        <span
          className={`motion-reduce-spatial min-w-1 basis-0 transition-opacity duration-(--portal-t-state) ease-(--portal-ease-out) [html[data-portal-input=key]_&]:transition-none! ${stageFill(stage)} ${selected && selected !== stage ? "opacity-35" : ""}`}
          data-stage-part={stage}
          key={stage}
          style={{ flexGrow: weight }}
        />
      ))}
    </div>
  );
}

function StageButton({
  onSelect,
  pressed,
  stage,
  totals,
  totalsHidden,
}: {
  onSelect: (stage: string) => void;
  pressed: boolean;
  stage: string;
  totals: StageTotals | undefined;
  totalsHidden: boolean;
}) {
  const count = totalsHidden ? { spoken: "", text: "" } : stageCount(totals, stage);
  return (
    <button
      aria-pressed={pressed}
      className={`portal-stage-button ${pressed ? "bg-portal-accent-soft text-citius-blue" : "text-brand-dark hover:bg-brand-light"}`}
      onClick={() => onSelect(pressed ? "" : stage)}
      type="button"
    >
      <span
        aria-hidden
        className={`row-start-2 size-2 shrink-0 rounded-full ${stageFill(stage)}`}
      />
      <span className="col-span-2 col-start-1 row-start-1">{stage}</span>
      {count.text ? (
        <span
          aria-hidden
          className={`row-start-2 tabular-nums ${pressed ? "font-semibold" : "text-brand-muted"}`}
        >
          {count.text}
        </span>
      ) : null}
      {count.spoken ? <span className="sr-only">, {count.spoken}</span> : null}
    </button>
  );
}

/**
 * One button per stage with how many Queries it holds, under a bar of their proportions. Takes its
 * stages and totals as props, so a list and a board can both show it.
 */
export function StageBar({
  className = "",
  label,
  onSelect,
  selected,
  stages,
  totals,
  totalsHidden = false,
}: StageBarProps) {
  const note = totalsHidden
    ? "Totals are hidden while a search or another filter is on."
    : unavailableTotalsNote(totals);
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="flex h-4 items-center gap-3">
        {totalsHidden ? null : <Proportions selected={selected} stages={stages} totals={totals} />}
        {note ? <p className="shrink-0 text-brand-muted text-xs">{note}</p> : null}
      </div>
      <fieldset aria-label={label} className="portal-stage-buttons">
        {stages.map((stage) => (
          <StageButton
            key={stage}
            onSelect={onSelect}
            pressed={stage === selected}
            stage={stage}
            totals={totals}
            totalsHidden={totalsHidden}
          />
        ))}
      </fieldset>
    </div>
  );
}
