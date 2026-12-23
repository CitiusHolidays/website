"use client";

import { Button } from "@/components/ui/application-button";

export function MoreRows({
  status,
  loadMore,
  label = "Load more",
}: {
  status: string;
  loadMore: (count: number) => void;
  label?: string;
}) {
  const more = () => loadMore(30);
  return status === "CanLoadMore" || status === "LoadingMore" ? (
    <Button
      className="portal-quiet-btn mt-1 -ml-[0.6rem]"
      disabled={status === "LoadingMore"}
      onClick={more}
      type="button"
    >
      {label}
    </Button>
  ) : null;
}
