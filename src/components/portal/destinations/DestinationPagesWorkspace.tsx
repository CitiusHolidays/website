// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PortalFilterActionsProvider } from "@/components/portal/PortalFilterActions";
import PortalListToolbar from "@/components/portal/PortalListToolbar";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { Button } from "@/components/ui/application-button";
import { createPortalSearchInput } from "@/lib/portal/searchInput";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { AddDestinationDialog } from "./AddDestinationDialog";
import { foundBy, type GuideRow, guideHref } from "./destinationWords";
import { GUIDE_COLUMNS, guideCard, guideLabel } from "./guideColumns";
import { TripsWithoutPage } from "./TripsWithoutPage";

const LOADING_ROWS = 25;
const NO_GUIDES: GuideRow[] = [];

function useSearch() {
  const [search, setSearch] = useState("");
  const [searchInput] = useState(() => createPortalSearchInput(""));
  useEffect(() => {
    searchInput.connect(setSearch);
    return searchInput.stop;
  }, [searchInput]);
  const clear = () => {
    setSearch("");
    searchInput.reset("");
  };
  return { clear, search, searchInput };
}

/** Every page travellers can be given about where they are going, and the trips that have none. */
export default function DestinationPagesWorkspace() {
  const router = useRouter();
  const today = useActiveLocalReferenceDate(true);
  const guides = useTrackedQuery(api.crm.destinationGuides.list, {});
  const without = useTrackedQuery(api.crm.destinationGuides.tripsWithoutPage, {
    referenceDate: today,
  });
  const { clear, search, searchInput } = useSearch();
  const [adding, setAdding] = useState(false);
  // Both together, so the notice never pushes down a list that is already being read.
  const rows = guides && without ? foundBy(guides, search) : undefined;
  return (
    <PortalFilterActionsProvider clearAllFilters={clear}>
      <h1 className="sr-only">Destination pages</h1>
      <PortalListToolbar
        actions={
          <Button
            disabled={!guides}
            onClick={() => setAdding(true)}
            type="button"
            variant="primary"
          >
            Add a destination
          </Button>
        }
        dateRange={undefined}
        filterSourceRows={null}
        filtersActive={search.trim() !== ""}
        jobCardFilterOptions={undefined}
        onClearAllFilters={clear}
        resultCount={rows ? rows.length : null}
        search={undefined}
        searchInput={searchInput}
        searchPlaceholder="Search by place"
        setDateRange={undefined}
        setJobCardFilter={undefined}
        setListFilterValue={undefined}
        showPeriodFilter={false}
        summary={
          <p className="-mt-2 text-pretty text-brand-muted text-sm max-md:hidden">
            What travellers read about where they are going. One page can serve every trip that goes
            there; staff choose it on the Job Card.
          </p>
        }
        title="Destination pages"
      />
      {rows && without ? <TripsWithoutPage more={without.more} trips={without.trips} /> : null}
      <SelectableDataTable
        columns={GUIDE_COLUMNS}
        columnsId="destination-pages"
        empty="No destination page yet. Add the first one, and every trip that goes there can use it."
        filtersActive={search.trim() !== ""}
        loadingRows={LOADING_ROWS}
        mobileCardRender={guideCard}
        rowHref={({ id }) => guideHref(id)}
        rowLabel={guideLabel}
        rows={rows}
      />
      <AddDestinationDialog
        guides={guides ?? NO_GUIDES}
        onAdded={(id) => router.push(guideHref(id))}
        onClose={() => setAdding(false)}
        open={adding}
      />
    </PortalFilterActionsProvider>
  );
}
