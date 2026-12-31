// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useEffect, useState } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PortalFilterActionsProvider } from "@/components/portal/PortalFilterActions";
import PortalListToolbar from "@/components/portal/PortalListToolbar";
import { PortalPageMessage } from "@/components/portal/PortalPageMessage";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { canAccessPage } from "@/lib/portal/permissions";
import { createPortalSearchInput } from "@/lib/portal/searchInput";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { PaymentPanel } from "./PaymentPanel";
import { CHECKED_COLUMN, PAYMENT_COLUMNS, paymentLabel } from "./paymentReviewColumns";
import {
  type PaymentRow,
  REVIEW_FILTERS,
  type ReviewFilters,
  shownPayments,
} from "./paymentReviewWords";

const LOADING_ROWS = 25;
const NO_FILTERS: ReviewFilters = { kind: "", status: "" };

function useReviewFilters() {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [searchInput] = useState(() => createPortalSearchInput(""));
  useEffect(() => {
    searchInput.connect(setSearch);
    return searchInput.stop;
  }, [searchInput]);
  const clear = () => {
    setFilters(NO_FILTERS);
    setSearch("");
    searchInput.reset("");
  };
  const setFilter = (field: string, value: string) =>
    setFilters((current) => ({ ...current, [field]: value }));
  const active = Boolean(filters.kind || filters.status || search.trim());
  return { active, clear, filters, search, searchInput, setFilter };
}

function PaymentReviewList() {
  const review = useTrackedQuery(api.crm.paymentReview.list, {});
  const { active, clear, filters, search, searchInput, setFilter } = useReviewFilters();
  const [panel, setPanel] = useState<{ open: boolean; row: PaymentRow }>();
  if (review && !review.on) {
    return (
      <PortalPageMessage
        body="An Admin can switch it on under Live controls in Settings."
        heading="h1"
        title="Payment review is switched off"
      />
    );
  }
  const rows = review && shownPayments(review.rows, filters, search);
  const checked = filters.status === "checked";
  return (
    <PortalFilterActionsProvider clearAllFilters={clear}>
      <h1 className="sr-only">Payment review</h1>
      <PortalListToolbar
        actions={undefined}
        dateRange={undefined}
        filterSourceRows={null}
        filtersActive={active}
        jobCardFilterOptions={undefined}
        listFilterConfig={REVIEW_FILTERS}
        listFilters={filters}
        onClearAllFilters={clear}
        resultCount={rows ? rows.length : null}
        search={undefined}
        searchInput={searchInput}
        searchPlaceholder="Search by invoice, trip or Cashfree id"
        setDateRange={undefined}
        setJobCardFilter={undefined}
        setListFilterValue={setFilter}
        showPeriodFilter={false}
        summary={
          <p className="-mt-2 text-pretty text-brand-muted text-sm">
            Cashfree payments that do not match a booking or an invoice. Nothing here moves money.
            {review?.complete === false
              ? " There are more than fit: only the newest of each kind are shown."
              : ""}
          </p>
        }
        title="Payment review"
      />
      <SelectableDataTable
        columns={checked ? [...PAYMENT_COLUMNS, CHECKED_COLUMN] : PAYMENT_COLUMNS}
        columnsId="payment-review"
        empty={checked ? "Nothing is marked as checked." : "Every payment matches."}
        filtersActive={Boolean(filters.kind || search.trim())}
        loadingRows={LOADING_ROWS}
        onOpenRow={(row) => setPanel({ open: true, row })}
        openRowId={panel?.open ? panel.row.id : null}
        rowLabel={paymentLabel}
        rows={rows}
      />
      {panel ? (
        <PaymentPanel
          key={panel.row.id}
          onClose={() => setPanel({ ...panel, open: false })}
          open={panel.open}
          row={panel.row}
        />
      ) : null}
    </PortalFilterActionsProvider>
  );
}

/** Finance's list of Cashfree payments that do not match (F107). */
export default function PaymentReviewWorkspace() {
  return canAccessPage(usePortalServerAccess(), "payment-review") ? (
    <PaymentReviewList />
  ) : (
    <PortalPageMessage
      body="It shows payments to people who may open invoices."
      heading="h1"
      title="Payment review is not open to you"
    />
  );
}
