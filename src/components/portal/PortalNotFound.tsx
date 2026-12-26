import Link from "next/link";
import { PortalNotFoundPalette } from "@/components/portal/PortalNotFoundPalette";
import { PortalPageMessage } from "@/components/portal/PortalPageMessage";
import { buttonVariants } from "@/components/ui/application-button-variants";

/** An unknown Staff Workspace address, shown inside the portal shell with a way back. */
export default function PortalNotFound() {
  return (
    <>
      <PortalNotFoundPalette />
      <PortalPageMessage
        actions={
          <Link className={buttonVariants({ variant: "primary" })} href="/portal" prefetch={false}>
            Go to your workspace
          </Link>
        }
        body="The link may be out of date, or the address may have a typo. Use the sidebar or go back to your workspace."
        data-portal-not-found=""
        heading="h1"
        title="This page does not exist"
      />
    </>
  );
}
