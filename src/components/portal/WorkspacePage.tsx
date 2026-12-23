import { type ReactNode, Suspense } from "react";
import { ListHeadLoading } from "./ListDetailLoadingPanel";
import PortalWorkspace from "./PortalWorkspace";

/**
 * A page without a `loading.js`. On a slow line React waits for the page's code after its HTML has
 * been shown, and without a place of its own to wait in, the whole sign-in shell comes back over it.
 */
export default function WorkspacePage({
  body,
  head = false,
  view,
}: {
  /** The page's grey body, the same for both waits. */
  body: ReactNode;
  /** Whether the page has the head with the search that lists share. */
  head?: boolean;
  view: string;
}) {
  return (
    <Suspense
      fallback={
        <div aria-busy="true" inert>
          {head ? <ListHeadLoading /> : null}
          {body}
        </div>
      }
    >
      <PortalWorkspace bodyLoading={body} view={view} />
    </Suspense>
  );
}
