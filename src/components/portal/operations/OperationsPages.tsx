"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { CalendarView } from "./CalendarView";
import { HotelsPage } from "./HotelsPage";
import { ManagersPage } from "./ManagersPage";
import { CalmMessage, OperationsFrame, TripsLoading, useAllowedViews } from "./OperationsFrame";
import {
  type OperationsPage,
  rememberView,
  type TripView,
  useLastView,
  viewHref,
} from "./operationsAddress";
import { useOperations } from "./operationsContext";
import { PeoplePage } from "./PeoplePage";
import { ToDoView } from "./ToDoView";
import { TripPage } from "./TripPage";
import { TripsView } from "./TripsView";

const PAGES = {
  calendar: CalendarView,
  hotels: HotelsPage,
  managers: ManagersPage,
  people: PeoplePage,
  todo: ToDoView,
  trips: TripsView,
} satisfies Record<Exclude<OperationsPage, "trip">, () => ReactNode>;

/** Opens the view this person chose last. */
export function OperationsHome() {
  const router = useRouter();
  const views = useAllowedViews();
  const view = useLastView(views.map(({ id }) => id));
  useEffect(() => router.replace(viewHref(view)), [router, view]);
  return <TripsLoading movesOn />;
}

export function OperationsTrip({ jobCardId }: { jobCardId: string }) {
  const views = useAllowedViews();
  const cameFrom = useLastView(views.map(({ id }) => id));
  return (
    <OperationsFrame current={cameFrom} withSearch={false}>
      <TripPage jobCardId={jobCardId} />
    </OperationsFrame>
  );
}

/** One of the three views. However somebody got here, a trip opened from it leads back to it. */
function OperationsView({ page }: { page: TripView }) {
  const Page = PAGES[page];
  useEffect(() => rememberView(page), [page]);
  return (
    <OperationsFrame current={page}>
      <Page />
    </OperationsFrame>
  );
}

export function OperationsArea({ page }: { page: Exclude<OperationsPage, "trip"> }) {
  const { reader } = useOperations();
  const Page = PAGES[page];
  if (page === "hotels" && !reader.seesHotels) {
    return (
      <CalmMessage title="Hotels are not open to you">
        <p>Operations keeps the hotels and the rooms.</p>
      </CalmMessage>
    );
  }
  if (page === "managers" && !reader.seesManagers) {
    return (
      <CalmMessage title="Tour managers are not open to you">
        <p>Operations keeps the list of who leads trips.</p>
      </CalmMessage>
    );
  }
  if (page === "todo" && !reader.canEdit) {
    return <OperationsHome />;
  }
  return page === "todo" || page === "trips" || page === "calendar" ? (
    <OperationsView page={page} />
  ) : (
    <div className="ops">
      <Page />
    </div>
  );
}
