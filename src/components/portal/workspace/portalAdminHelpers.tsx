"use client";

import { Loader2 } from "lucide-react";
import { use, useEffect, useRef } from "react";
import {
  beginPortalLoading,
  endPortalLoading,
  PageBodyLoadingContext,
} from "@/components/portal/portalLoadingStore";

export function EmptyState({ label }: { label: string }) {
  return (
    <div className="rounded-2xl border border-brand-border border-dashed bg-white p-8 text-center text-brand-muted text-sm">
      {label}
    </div>
  );
}

export function LoadingPanel() {
  usePortalLoadingAnnouncement();
  return (
    <div
      aria-busy="true"
      className="grid min-h-60 place-items-center rounded-2xl border border-brand-border bg-white"
    >
      <div aria-hidden="true" className="flex items-center gap-2 text-brand-muted text-sm">
        <Loader2 className="animate-spin text-citius-orange" size={18} />
        Loading portal data
      </div>
    </div>
  );
}

/** A page's own code is on its way. Every page gives `bodyLoading` to `PortalWorkspace` for this. */
export function PortalViewLoading() {
  const bodyLoading = use(PageBodyLoadingContext);
  usePortalLoadingAnnouncement();
  return bodyLoading ? (
    <div aria-busy="true">
      <div inert>{bodyLoading}</div>
    </div>
  ) : (
    <PlainBlock />
  );
}

/** For a part inside a page, whose shape is not the page's own. */
export function PortalPartLoading() {
  usePortalLoadingAnnouncement();
  return <PlainBlock />;
}

function PlainBlock() {
  return (
    <div aria-busy="true" className="min-h-[12rem]">
      <div
        aria-hidden="true"
        className="min-h-[12rem] rounded-xl bg-brand-light/60 motion-safe:animate-pulse"
      />
    </div>
  );
}

/** Says that a page is loading, once for all the stand-ins it goes through. */
export function PortalLoadingMessage({ title }: { title: string }) {
  usePortalLoadingAnnouncement(`Loading ${title}`);
  return null;
}

export function usePortalLoadingAnnouncement(message?: string) {
  const waitRef = useRef<symbol | null>(null);
  useEffect(() => {
    waitRef.current = beginPortalLoading(message);
    return () => {
      if (waitRef.current) {
        endPortalLoading(waitRef.current);
        waitRef.current = null;
      }
    };
  }, [message]);
}
