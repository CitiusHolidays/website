import { SALES_PIPELINE_STAGES } from "@/lib/portal/constants";
import { QueriesHeadLoading } from "../workspace/stageBar/QueriesHeadLoading";
import { PipelineSkeletonCard } from "./PipelineSkeletonCard";

const CARDS = ["first", "second", "third"];

/** The board below the head: its controls, then a column per stage. */
export function PipelineBodyLoading() {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="h-10 w-48 rounded-lg bg-brand-light motion-safe:animate-pulse max-md:h-12 md:w-80" />
        <div className="flex h-10 items-center gap-3 max-md:h-11 max-md:w-full max-md:justify-between">
          <div className="h-full w-33 rounded-lg bg-brand-light motion-safe:animate-pulse" />
          <div className="h-full w-29.5 rounded-lg bg-brand-light motion-safe:animate-pulse" />
        </div>
      </div>
      <div className="portal-pipeline-board">
        {SALES_PIPELINE_STAGES.map((stage, index) => (
          <div
            className={`min-w-50 flex-1 basis-0 overflow-hidden rounded-xl bg-portal-canvas p-2 ${
              index === 0 ? "" : "max-md:hidden"
            }`}
            data-loading-column
            key={stage}
          >
            <div className="mx-1 mt-2 mb-4 h-4 w-24 rounded bg-white motion-safe:animate-pulse" />
            <div className="grid gap-2">
              {CARDS.map((card) => (
                <PipelineSkeletonCard key={card} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The board before its code arrives: the head of Sales Queries, then a column per stage. */
export default function PipelineLoadingPanel() {
  return (
    <section
      aria-busy="true"
      aria-label="Loading Pipeline View"
      data-testid="pipeline-loading-panel"
    >
      <div className="sr-only" role="status">
        Loading Pipeline View
      </div>
      <QueriesHeadLoading />
      <PipelineBodyLoading />
    </section>
  );
}
