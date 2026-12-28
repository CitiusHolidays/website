"use client";

import { useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";

/** Copies a link. `refused` says that the browser would not, so the link has to be shown. */
export function useCopyLink(url: string | null) {
  const toast = usePortalToast();
  const [refused, setRefused] = useState(false);
  const copy = () => {
    if (!url) {
      return;
    }
    const refuse = () => setRefused(true);
    try {
      navigator.clipboard.writeText(url).then(() => {
        setRefused(false);
        toast.success("Payment link copied.");
      }, refuse);
    } catch {
      refuse();
    }
  };
  return { copy, refused };
}
