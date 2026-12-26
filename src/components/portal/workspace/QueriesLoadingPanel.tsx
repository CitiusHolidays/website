import { SkeletonMobileCards, SkeletonTable } from "@/components/motion-ui/skeleton";
import { QueriesHeadLoading } from "./stageBar/QueriesHeadLoading";

/** The list's default columns and one table page. */
const COLUMN_COUNT = 8;
const ROW_COUNT = 25;

/** The list below the head. */
export function QueriesBodyLoading() {
  return (
    <div>
      <div className="md:hidden" data-testid="queries-loading-cards">
        <SkeletonMobileCards />
      </div>
      <div className="hidden md:block" data-testid="queries-loading-table">
        <SkeletonTable columnCount={COLUMN_COUNT} rowCount={ROW_COUNT} />
      </div>
    </div>
  );
}

export default function QueriesLoadingPanel() {
  return (
    <section
      aria-busy="true"
      aria-label="Loading All Sales Queries"
      data-testid="queries-loading-panel"
    >
      <div className="sr-only" role="status">
        Loading All Sales Queries
      </div>
      <QueriesHeadLoading />
      <QueriesBodyLoading />
    </section>
  );
}
