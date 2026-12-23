"use client";

import { api } from "@convex/_generated/api";
import { Select } from "@/components/portal/PortalModalForm";
import { Button } from "@/components/ui/application-button";
import { travelBatchSelectOptions } from "@/lib/portal/entityModalLinks";
import { useTrackedPaginatedQuery as usePaginatedQuery } from "@/lib/portal/trackedConvexSubscriptions";

const SERIES_PER_PAGE = 50;

/** The Travel Batches of the chosen Job Card, read only while this field is on screen. */
export function EntityModalTravelBatchSelect({ form, updateForm }) {
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.jobCards.listTravelBatches,
    form.jobCardId ? { jobCardId: form.jobCardId } : "skip",
    { initialNumItems: SERIES_PER_PAGE }
  );
  const loadMoreSeries = () => loadMore(SERIES_PER_PAGE);
  const loading = Boolean(form.jobCardId) && status === "LoadingFirstPage";
  return (
    <div className="min-w-0">
      <Select
        formField="travelBatchId"
        label="Travel in Series"
        onChange={updateForm}
        options={travelBatchSelectOptions(results, form, { loading })}
        value={form.travelBatchId || ""}
      />
      {status === "CanLoadMore" ? (
        <Button className="portal-small-btn mt-1.5" onClick={loadMoreSeries} type="button">
          Load more series
        </Button>
      ) : null}
    </div>
  );
}
