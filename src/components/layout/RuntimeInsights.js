"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { loadOrElse } from "@/lib/loadOrElse";
import { measuredAddress } from "@/lib/privateAddress";

const Nothing = () => null;
/** Both send the whole address of the page, its query included, as `url`. */
const withoutPrivateWords = (event) => ({ ...event, url: measuredAddress(event.url) });

const Analytics = dynamic(
  loadOrElse(
    "Analytics",
    () => import("@vercel/analytics/next").then((module) => module.Analytics),
    Nothing
  ),
  { ssr: false }
);

const SpeedInsights = dynamic(
  loadOrElse(
    "Speed Insights",
    () => import("@vercel/speed-insights/next").then((module) => module.SpeedInsights),
    Nothing
  ),
  { ssr: false }
);

// Pages that carry a one-time token in the URL fragment: no third-party page measurement there.
const UNMEASURED_PATHS = new Set(["/tour-feedback", "/app/invite", "/app/sign-in"]);

function RouteRuntimeInsights() {
  const pathname = usePathname();
  if (UNMEASURED_PATHS.has(pathname)) {
    return null;
  }
  return (
    <>
      <Analytics beforeSend={withoutPrivateWords} />
      <SpeedInsights beforeSend={withoutPrivateWords} />
    </>
  );
}

export default function RuntimeInsights() {
  return (
    <Suspense fallback={null}>
      <RouteRuntimeInsights />
    </Suspense>
  );
}
