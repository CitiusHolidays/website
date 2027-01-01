"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent } from "react";
import { syncNotificationDeepLink } from "@/lib/portal/syncNotificationDeepLink";

/** Runs notification `?open=` deep links after portal workspace data is available. */
export function usePortalNotificationDeepLink({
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
  const router = useRouter();
  const openPage = useEffectEvent((href) => router.replace(href));
  useEffect(() => {
    syncNotificationDeepLink({
      allowed,
      approvals,
      canFetch,
      dateRange,
      deepLinkHandledRef,
      expenses,
      jobCardFilter,
      jobCards,
      leaves,
      listFilterConfig,
      listFilters,
      openModal,
      openPage,
      pathname,
      proposals,
      queries,
      queryDeepLinkDetail,
      search,
      searchParams,
      tickets,
      toast,
    });
  }, [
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
  ]);
}
