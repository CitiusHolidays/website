"use client";

import { ChevronRight } from "lucide-react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { canOpenTravellerApp } from "./jobCardPageModel";

const CHIPS = ["w-28", "w-44", "w-20", "w-32"];
const COLUMNS = ["blockers", "actions"];
const ROWS = ["w-3/5", "w-2/5", "w-1/2", "w-2/5", "w-3/5"];
const FACTS = ["client", "destination", "dates", "pax", "query", "proposal"];
const LINKS = ["w-28", "w-20", "w-12", "w-12", "w-24", "w-28", "w-32", "w-24"];
const TABS = ["Job Card", "Traveller app"];
const BLOCK = "rounded bg-brand-dark/5";

/** The Job Card's page before its facts arrive: the same head, columns and rows, still empty. */
export function JobCardPageLoading({ message = "Loading this Job Card…" }: { message?: string }) {
  const appOpen = canOpenTravellerApp(usePortalServerAccess());
  return (
    <div aria-busy="true" className="@container" data-testid="job-card-loading">
      <p className="sr-only" role="status">
        {message}
      </p>
      <div
        aria-hidden="true"
        className="-mx-4 -mt-4 @3xl:flex @3xl:items-center border-brand-border border-b px-4 sm:-mx-6 sm:-mt-6 sm:px-6 lg:-mt-5"
      >
        <div className="flex @3xl:min-h-15 min-h-12 flex-1 items-center gap-1 text-[length:var(--portal-meta-size)] text-brand-muted">
          Job Cards
          <ChevronRight size={14} />
          <span className={`ml-1 h-4 w-28 ${BLOCK}`} />
        </div>
        <div className="flex min-h-9 @3xl:pb-0 pb-3">
          <span className={`h-9 @3xl:w-36 w-full ${BLOCK}`} />
        </div>
      </div>
      <div aria-hidden="true" className="@4xl:pt-7 pt-6">
        <div className={`h-7.5 w-3/5 ${BLOCK}`} />
        <div className="mt-3 flex flex-wrap gap-1.5">
          {CHIPS.map((width) => (
            <span className={`h-6.5 ${width} ${BLOCK}`} key={width} />
          ))}
        </div>
      </div>
      {appOpen ? (
        <div
          aria-hidden="true"
          className="-mx-4 mt-4 flex border-brand-border border-b sm:-mx-6 sm:px-6 md:gap-6"
          data-testid="job-card-loading-tabs"
        >
          {TABS.map((tab) => (
            <span
              className="-mb-px inline-flex min-h-11 items-center justify-center border-transparent border-b-2 font-medium text-brand-muted text-sm max-md:flex-1"
              key={tab}
            >
              {tab}
            </span>
          ))}
        </div>
      ) : null}
      <div aria-hidden="true" className="@4xl:grid @4xl:grid-cols-[minmax(0,1fr)_11.5rem] gap-14">
        <div className="@container max-w-4xl pt-6">
          <div className="border-brand-border border-t py-6">
            <div className={`mt-2 mb-5 h-5 w-40 ${BLOCK}`} />
            <div className="grid @2xl:grid-cols-2 gap-x-10 gap-y-6">
              {COLUMNS.map((column) => (
                <div className="divide-y divide-brand-border" key={column}>
                  {ROWS.map((width, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder rows never reorder.
                    <div className="flex h-11 items-center" key={`${column}-${index}`}>
                      <div className={`h-4 ${width} ${BLOCK}`} />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="border-brand-border border-t py-6">
            <div className={`mt-2 mb-5 h-5 w-24 ${BLOCK}`} />
            <div className="grid grid-cols-2 gap-x-6 gap-y-5">
              {FACTS.map((fact) => (
                <div className={`h-9 w-3/5 ${BLOCK}`} key={fact} />
              ))}
            </div>
          </div>
        </div>
        <div className="mt-7 @4xl:block hidden space-y-5 border-brand-border border-l pt-2 pl-3">
          {LINKS.map((width, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder rows never reorder.
            <div className={`h-4 ${width} ${BLOCK}`} key={index} />
          ))}
        </div>
      </div>
    </div>
  );
}
