import type { ReactNode } from "react";
import { Skeleton } from "@/components/motion-ui/skeleton";
import { ListHeadLoading, TableLoading } from "./ListDetailLoadingPanel";
import { PortalFigureStrip } from "./PortalFigureStrip";
import { FinanceTotals } from "./workspace/admin/finance/FinanceTotals";
import { LeaveBalancesLoading } from "./workspace/admin/LeaveBalancesLoading";
import { PortalLoadingMessage } from "./workspace/portalAdminHelpers";
import { TicketFigures } from "./workspace/ticketing/TicketFigures";

/** A whole page before any of it is here: its head, then the shape of its content. */
export function PageLoadingPanel({
  children,
  longTitle,
  search,
  title,
}: {
  children: ReactNode;
  longTitle?: boolean;
  search?: boolean;
  title: string;
}) {
  return (
    <section aria-busy="true" aria-label={`Loading ${title}`}>
      <PortalLoadingMessage title={title} />
      <div inert>
        <ListHeadLoading longTitle={longTitle} search={search} />
        {children}
      </div>
    </section>
  );
}

function SectionLoading({
  children,
  className = "",
  titleClassName = "h-6",
  width,
}: {
  children: ReactNode;
  className?: string;
  titleClassName?: string;
  width: string;
}) {
  return (
    <div className={`border-brand-border border-t pt-5 ${className}`}>
      <div className={`mb-3 flex items-center ${titleClassName}`}>
        <Skeleton className={`h-4 ${width}`} />
      </div>
      {children}
    </div>
  );
}

/** The switch between the parts of a page. Its height is the track's: 36px, and 44px to tap. */
export function TabsLoading({ width }: { width: string }) {
  return <Skeleton className={`mb-4 h-10 pointer-coarse:h-12 rounded-lg max-md:h-12 ${width}`} />;
}

/** Leave: the balances, then the requests. */
export function LeaveBodyLoading() {
  return (
    <div className="space-y-4">
      <LeaveBalancesLoading />
      <TableLoading columnCount={7} />
    </div>
  );
}

const ANY_DATE = { from: null, to: null };

/** Ticket Dashboard: the totals, then the newest tickets. */
export function TicketDashboardBodyLoading() {
  return (
    <div className="space-y-5">
      <TicketFigures dateRange={ANY_DATE} summary={undefined} />
      {/* As tall as the link to all tickets beside the title. */}
      <SectionLoading titleClassName="h-7.5 max-md:h-9.5" width="w-32">
        <TableLoading columnCount={7} rowCount={8} />
      </SectionLoading>
    </div>
  );
}

/** Hotels on its first tab, Room Count: a line of counts and a short table. */
export function RoomCountBodyLoading() {
  return (
    <div>
      <TabsLoading width="w-68" />
      <div className="min-h-9" />
      <div className="mt-4 max-w-2xl">
        <TableLoading columnCount={4} rowCount={4} />
      </div>
    </div>
  );
}

/** Flights on its first tab, Schedule. */
export function ScheduleBodyLoading() {
  return (
    <div>
      <TabsLoading width="w-40" />
      <TableLoading columnCount={6} rowCount={12} />
    </div>
  );
}

const REPORT_FIGURES = [
  { label: "Pipeline budget", value: null },
  { label: "Total revenue", value: null },
  { label: "Confirmed / lost", value: null },
];

/** Reports: three totals, then two short lists side by side. */
export function ReportsBodyLoading() {
  return (
    <div className="space-y-6">
      <PortalFigureStrip figures={REPORT_FIGURES} stacked />
      <div className="grid gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <SectionLoading className="min-w-0" width="w-56">
          <TableLoading columnCount={4} rowCount={8} />
        </SectionLoading>
        <SectionLoading className="min-w-0" width="w-44">
          <TableLoading columnCount={4} rowCount={4} />
        </SectionLoading>
      </div>
    </div>
  );
}

/** Finance on its first tab, Outstanding payments: the totals, then the table. */
export function FinanceBodyLoading() {
  return (
    <div>
      <TabsLoading width="w-96 max-w-full" />
      <div className="mb-4">
        <FinanceTotals />
      </div>
      <TableLoading columnCount={5} />
    </div>
  );
}

/** Settings on its first tab, Staff. */
export function SettingsBodyLoading() {
  return (
    <div>
      <TabsLoading width="w-96 max-w-full" />
      <SectionLoading titleClassName="h-11" width="w-28">
        <TableLoading columnCount={5} rowCount={4} />
      </SectionLoading>
    </div>
  );
}

const HOME_ROWS = ["first", "second", "third", "fourth"];

function HomeBlockLoading({ width }: { width: string }) {
  return (
    <SectionLoading className="min-w-0 xl:flex-1" width={width}>
      <div className="space-y-4">
        {HOME_ROWS.map((row) => (
          <Skeleton className="h-10 rounded-lg" key={row} />
        ))}
      </div>
    </SectionLoading>
  );
}

/** Home: the greeting, then blocks of rows. Which blocks these are depends on the role. */
export function HomeBodyLoading() {
  return (
    <div className="space-y-8">
      <div>
        <Skeleton className="h-7 w-64 max-w-full" />
        <div className="h-5" />
      </div>
      <HomeBlockLoading width="w-40" />
      <div className="flex flex-col gap-8 xl:flex-row">
        <HomeBlockLoading width="w-32" />
        <HomeBlockLoading width="w-44" />
      </div>
    </div>
  );
}

/** A page that opens on its own title and one panel. */
export function PanelBodyLoading() {
  return (
    <div className="grid gap-6">
      <Skeleton className="h-7 w-56 max-w-full" />
      <Skeleton className="h-40 rounded-xl" />
    </div>
  );
}
