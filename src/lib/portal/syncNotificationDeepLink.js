import {
  buildModalInitial,
  getDeepLinkQueryId,
  isDeepLinkDataReady,
  resolveDeepLink,
} from "@/lib/portal/notificationTargets";
import { isRecordKind } from "@/lib/portal/recordLink";
import { serializeUrlFilterState } from "@/lib/portal/urlFilterState";
import { isQueryDecided } from "@/lib/portal/workflow";

function focusedQueryRows(targetId, detail) {
  if (
    detail.id !== targetId ||
    detail.row === undefined ||
    (detail.row && String(detail.row.id) !== targetId)
  ) {
    return;
  }
  return detail.row ? [detail.row] : [];
}

/**
 * A notice or an email keeps asking for what has been done since. Then there is nothing left to fill
 * in, and the query or its Job Card opens in place of the form: Back does not come here again.
 */
function whatIsDone({ entityId, modal, queryId }, queryRows) {
  if (modal === "salesDecision") {
    return isQueryDecided(queryRows.find((row) => row.id === entityId)) ? { open: "query" } : null;
  }
  const jobCardId =
    modal === "jobCard" && !entityId && queryRows.find((row) => row.id === queryId)?.jobCardId;
  return jobCardId ? { page: `/portal/job-cards/${encodeURIComponent(jobCardId)}` } : null;
}

/** Applies `?open=` / `?id=` notification deep links once required record data is ready. */
export function syncNotificationDeepLink({
  searchParams,
  allowed,
  canFetch,
  queries,
  queryDeepLinkDetail,
  proposals,
  jobCards,
  tickets,
  leaves,
  expenses,
  approvals,
  deepLinkHandledRef,
  openModal,
  openPage,
  toast,
  pathname,
  search,
  dateRange,
  jobCardFilter,
  listFilters,
  listFilterConfig,
}) {
  const open = searchParams.get("open");
  const id = searchParams.get("id");
  const queryId = searchParams.get("queryId");
  if (!open) {
    deepLinkHandledRef.current = "";
    return;
  }
  if (!(allowed && canFetch)) {
    return;
  }

  // The record drawer reads its own record. The resolver below knows only the workspace's lists.
  if (isRecordKind(open)) {
    return;
  }

  const focusedQueryId = getDeepLinkQueryId({ id, open, queryId });
  const queryRows =
    focusedQueryId && queryDeepLinkDetail
      ? focusedQueryRows(focusedQueryId, queryDeepLinkDetail)
      : queries;

  const deepLinkCollections = {
    approvals,
    expenses,
    jobCards,
    leaves,
    proposals,
    queries: queryRows,
    tickets,
  };

  const signature = `${open}:${id || ""}:${queryId || ""}`;
  if (deepLinkHandledRef.current === signature) {
    return;
  }

  const resolved = resolveDeepLink({ id, open, queryId }, deepLinkCollections);
  if (resolved.status === "none" || resolved.status === "loading") {
    return;
  }

  if (resolved.status === "missing") {
    deepLinkHandledRef.current = signature;
    toast.error("Record not found or you may not have access.");
    const params = serializeUrlFilterState(
      { dateRange, jobCardFilter, listFilters, search },
      listFilterConfig,
      { preserveTab: true, searchParams }
    );
    const qs = params.toString();
    window.history.replaceState(window.history.state, "", qs ? `${pathname}?${qs}` : pathname);
    return;
  }

  if (!isDeepLinkDataReady(resolved.modal, deepLinkCollections)) {
    return;
  }

  const done = whatIsDone(resolved, queryRows);
  if (done?.page) {
    deepLinkHandledRef.current = signature;
    openPage(done.page);
    return;
  }
  if (done) {
    const params = new URLSearchParams(searchParams);
    params.set("open", done.open);
    window.history.replaceState(window.history.state, "", `${pathname}?${params}`);
    return;
  }

  const initial = buildModalInitial(
    resolved.modal,
    { entityId: resolved.entityId, queryId: resolved.queryId },
    deepLinkCollections
  );
  if (!initial) {
    deepLinkHandledRef.current = signature;
    toast.error("Record not found or you may not have access.");
    const params = serializeUrlFilterState(
      { dateRange, jobCardFilter, listFilters, search },
      listFilterConfig,
      { preserveTab: true, searchParams }
    );
    const qs = params.toString();
    window.history.replaceState(window.history.state, "", qs ? `${pathname}?${qs}` : pathname);
    return;
  }

  deepLinkHandledRef.current = signature;
  openModal(resolved.modal, initial);
}
