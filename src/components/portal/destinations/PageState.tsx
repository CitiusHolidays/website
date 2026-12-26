import { Badge } from "@/components/portal/workspace/portalWorkspaceListUi";
import type { GuideRow } from "./destinationWords";

/** Whether travellers can read the page, and whether they read its last text. */
export function PageState({
  guide: { hasUnpublishedChanges, publishedAt },
}: {
  guide: Pick<GuideRow, "hasUnpublishedChanges" | "publishedAt">;
}) {
  if (publishedAt === null) {
    return <Badge label="Draft" tone="blue" />;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <Badge label="Published" tone="green" />
      {hasUnpublishedChanges ? (
        <span className="whitespace-nowrap text-[length:var(--portal-meta-size)] text-brand-muted">
          Draft has changes
        </span>
      ) : null}
    </span>
  );
}
