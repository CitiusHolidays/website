"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PortalPageMessage } from "@/components/portal/PortalPageMessage";
import { Button } from "@/components/ui/application-button";
import { buttonVariants } from "@/components/ui/application-button-variants";
import { classifyPortalRouteError } from "@/lib/portal/portalRouteError";

const COPY = {
  forbidden: {
    body: "Your staff role does not include this page or record. If you were signed out, sign in again.",
    title: "You do not have access to this",
  },
  missing: {
    body: "It may have been removed, or the link is incomplete.",
    title: "This record could not be found",
  },
  unavailable: {
    body: "Check your connection and try again.",
    title: "This page could not be loaded",
  },
} as const;

const LINK_BODY =
  "Check your connection and try again. The link you opened may also be incomplete: then open the page without it.";

/**
 * The Staff Workspace error panel. It renders inside the portal shell, so it reads like
 * the "no access" page and always offers a way back to the workspace. A mistyped record or Job Card
 * in the address fails every retry, so an address that carries one can also be opened without it.
 */
export default function PortalRouteError({ error, retry }: { error: unknown; retry?: () => void }) {
  const kind = classifyPortalRouteError(error);
  const copy = COPY[kind];
  const fromLink = Boolean(useSearchParams()?.size) && kind === "unavailable";
  return (
    <PortalPageMessage
      actions={
        <>
          {kind === "unavailable" && retry ? (
            <Button onClick={() => retry()} type="button" variant="primary">
              Try again
            </Button>
          ) : null}
          {fromLink ? (
            // A full load: the error screen stays while only the search part of an address changes.
            <Button
              onClick={() => window.location.assign(window.location.pathname)}
              type="button"
              variant="outline"
            >
              Open without the link
            </Button>
          ) : null}
          <Link
            className={buttonVariants({ variant: kind === "unavailable" ? "outline" : "primary" })}
            href="/portal"
            prefetch={false}
          >
            Go to your workspace
          </Link>
          {kind === "forbidden" ? (
            <Link
              className={buttonVariants({ variant: "outline" })}
              href="/auth/connect"
              prefetch={false}
            >
              Sign in again
            </Link>
          ) : null}
        </>
      }
      body={fromLink ? LINK_BODY : copy.body}
      data-portal-route-error={kind}
      role="alert"
      title={copy.title}
    />
  );
}
