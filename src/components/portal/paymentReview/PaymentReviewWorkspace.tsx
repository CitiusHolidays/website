// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useConvexAuth } from "convex/react";
import { useEffect, useState } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PortalFilterActionsProvider } from "@/components/portal/PortalFilterActions";
import PortalListToolbar from "@/components/portal/PortalListToolbar";
import { PortalPageMessage } from "@/components/portal/PortalPageMessage";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { canAccessPage } from "@/lib/portal/permissions";
import { createPortalSearchInput } from "@/lib/portal/searchInput";
import { PaymentPanel } from "./PaymentPanel";
import { CHECKED_COLUMN, PAYMENT_COLUMNS, paymentLabel } from "./paymentReviewColumns";
import {
  emptyWords,
  markedWords,
  type PaymentRow,
  REVIEW_FILTERS,
  type ReviewFilters,
  shownPayments,
  stateWords,
  UNCLEAR,
} from "./paymentReviewWords";
import { type LookState, usePaymentPages } from "./usePaymentPages";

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

const LINE_BUTTON = "ml-2 inline-flex items-center text-citius-blue underline max-md:min-h-11";

/** What the list is, what cannot be on it, whether it is all there, and what was marked. */
function ReviewSummary({
  marked,
  onRetry,
  onShowMarked,
  state,
  unclear,
}: {
  /** How many are marked as checked, or 0 while the list shows those. */
  marked: number;
  onRetry: () => void;
  onShowMarked: () => void;
  state: LookState;
  unclear: boolean;
}) {
  const notWhole = stateWords(state);
  return (
    <div className="-mt-2 grid gap-1 text-pretty text-brand-muted text-sm">
      <p>
        Cashfree payments that do not match a booking or an invoice. Nothing here moves money. Two
        kinds show only in Cashfree: a payment it never told this site about, and a website payment
        without a booking from before this page recorded them.
      </p>
      {notWhole ? (
        <p className="font-medium text-brand-dark" role="status">
          {notWhole}
          {state === "failed" ? (
            <button className={LINE_BUTTON} onClick={onRetry} type="button">
              Try again
            </button>
          ) : null}
        </p>
      ) : null}
      {unclear ? <p className="font-medium text-brand-dark">{UNCLEAR}</p> : null}
      {marked > 0 ? (
        <p>
          {markedWords(marked)}.
          <button className={LINE_BUTTON} onClick={onShowMarked} type="button">
            Show {marked === 1 ? "it" : "them"}
          </button>
        </p>
      ) : null}
    </div>
  );
}

/** Every page together, newest first. A payment can be on two pages, and is shown once. */
function useReview() {
  const { isAuthenticated } = useConvexAuth();
  const { pages, retry, state } = usePaymentPages(
    api.crm.paymentReview.list,
    true,
    isAuthenticated
  );
  const rows = [
    ...new Map(pages.flatMap((page) => page.rows).map((row) => [row.id, row])).values(),
  ].sort((one, other) => other.since - one.since);
  return {
    on: pages[0]?.on,
    retry,
    rows,
    state,
    unclear: pages.some((page) => page.unclear),
    wholeCompany: pages[0]?.wholeCompany === true,
  };
}

function PaymentReviewList() {
  const { on, retry, rows: found, state, unclear, wholeCompany } = useReview();
  const { active, clear, filters, search, searchInput, setFilter } = useReviewFilters();
  const [panel, setPanel] = useState<{ open: boolean; row: PaymentRow }>();
  if (on === false) {
    return (
      <PortalPageMessage
        body="An Admin can switch it on under Live controls in Settings."
        heading="h1"
        title="Payment review is switched off"
      />
    );
  }
  const shown = shownPayments(found, filters, search);
  // While it still looks, an empty list is drawn as loading and not as an answer.
  const rows = state === "looking" && shown.length === 0 ? undefined : shown;
  const checked = filters.status === "checked";
  const marked = found.filter((row) => row.checked !== null).length;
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
        resultCount={state === "done" ? shown.length : null}
        search={undefined}
        searchInput={searchInput}
        searchPlaceholder="Invoice, trip or Cashfree id"
        setDateRange={undefined}
        setJobCardFilter={undefined}
        setListFilterValue={setFilter}
        showPeriodFilter={false}
        summary={
          <ReviewSummary
            marked={checked ? 0 : marked}
            onRetry={retry}
            onShowMarked={() => {
              clear();
              setFilter("status", "checked");
            }}
            state={state}
            unclear={unclear}
          />
        }
        title="Payment review"
      />
      <SelectableDataTable
        columns={checked ? [...PAYMENT_COLUMNS, CHECKED_COLUMN] : PAYMENT_COLUMNS}
        columnsId="payment-review"
        empty={emptyWords(state, { checked, marked, unclear, wholeCompany })}
        // "No matches" is an answer too, so it waits until everything was looked at.
        filtersActive={state === "done" && Boolean(filters.kind || search.trim())}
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
