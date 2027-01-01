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

  // A notice or an email keeps asking for the decision after it was made. There is nothing left to
  // decide, so it opens the query, in place of this address: Back does not come here again.
  if (
    resolved.modal === "salesDecision" &&
    isQueryDecided(queryRows.find((row) => row.id === resolved.entityId))
  ) {
    const params = new URLSearchParams(searchParams);
    params.set("open", "query");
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
