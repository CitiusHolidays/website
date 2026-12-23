"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

/** The shape of the tab the address opens. A tab without its own is the page's first one. */
export function TabLoading({ first, tabs }: { first: ReactNode; tabs: Record<string, ReactNode> }) {
  const tab = useSearchParams().get("tab") ?? "";
  return tabs[tab] ?? first;
}
