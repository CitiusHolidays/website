import Link from "next/link";
import type { ComponentProps } from "react";
import { browserSavesData } from "@/lib/portal/lateCode";
import { getPortalViewComponentForHref } from "@/lib/portal/portalRouteManifest";

/**
 * The workspace's pages share one download, so the next one costs a few KB and is fetched as soon as its
 * link shows. A page with code of its own waits until a person points at its link, or until the page is
 * quiet (`usePortalLinkPrefetch`).
 */
const isCheapToFetch = (href: string) =>
  getPortalViewComponentForHref(href.split("?", 1)[0]) !== undefined && !browserSavesData();

/** A link of the menu. */
export function PortalMenuLink({
  waitsForIntent = false,
  ...props
}: Omit<ComponentProps<typeof Link>, "prefetch"> & {
  href: string;
  /** Fetches nothing until a person points at it: for a second way to a page, not a page of its own. */
  waitsForIntent?: boolean;
}) {
  return (
    <Link
      {...props}
      data-waits-for-intent={waitsForIntent || undefined}
      prefetch={isCheapToFetch(props.href) && !waitsForIntent ? "auto" : false}
    />
  );
}
