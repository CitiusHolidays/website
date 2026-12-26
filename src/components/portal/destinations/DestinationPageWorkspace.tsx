// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import { buttonVariants } from "@/components/ui/application-button-variants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { DestinationEditor } from "./DestinationEditor";
import { DestinationPageLoading } from "./DestinationPageLoading";
import { DESTINATION_PAGES, type Guide } from "./destinationWords";
import { PageInUseDialog } from "./PageInUseDialog";

function PageGone() {
  return (
    <div className="py-2" data-portal-route-error="missing" role="alert">
      <h1 className="font-heading font-semibold text-[length:var(--portal-record-title-size)] text-brand-dark leading-tight">
        This destination page is not available
      </h1>
      <p className="mt-3 max-w-prose text-brand-muted text-sm">
        It may have been removed. The pages that are there are in the list.
      </p>
      <div className="mt-6">
        <Link
          className={buttonVariants({ variant: "primary" })}
          href={DESTINATION_PAGES}
          prefetch={false}
        >
          Go to Destination pages
        </Link>
      </div>
    </div>
  );
}

function LoadedPage({
  gone,
  guide,
  onRemoved,
  onRemoving,
}: {
  /** What to show once someone else removed the page, unless text here would be lost. */
  gone: ReactNode;
  guide: Guide;
  onRemoved: () => void;
  /** This person removes the page, or could not after all. */
  onRemoving: (removing: boolean) => void;
}) {
  const removeGuide = useMutation(api.crm.destinationGuides.remove);
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const [inUse, setInUse] = useState(false);
  const { draft, id, publishedAt, tripCount } = guide;
  const askToRemove = async () => {
    if (tripCount > 0) {
      setInUse(true);
      return;
    }
    const removed = await confirm({
      confirmLabel: "Remove",
      danger: true,
      message: `No trip uses this page. Its text and its photo go with it${publishedAt === null ? "" : ", the published version too"}.`,
      onConfirm: async () => {
        onRemoving(true);
        try {
          await removeGuide({ guideId: id });
        } catch (error) {
          onRemoving(false);
          throw error;
        }
        onRemoved();
      },
      title: `Remove ${draft.title}?`,
    });
    if (removed) {
      toast.success(`${draft.title} removed`);
    }
  };
  return (
    <>
      <DestinationEditor
        gone={gone}
        guide={guide}
        remove={{
          danger: tripCount === 0,
          id: "remove",
          label: "Remove this page",
          onSelect: askToRemove,
        }}
      />
      <PageInUseDialog guide={guide} onClose={() => setInUse(false)} open={inUse} />
    </>
  );
}

/** One destination page at its own address: its text, and taking it away. */
export default function DestinationPageWorkspace({ guideId }: { guideId: string }) {
  const router = useRouter();
  const guide = useTrackedQuery(api.crm.destinationGuides.get, { guideId });
  const [removing, setRemoving] = useState(false);
  /** The page as it was last, for text that is still being written when someone else removes it. */
  const [last, setLast] = useState<{ guide: Guide; guideId: string } | null>(null);
  if (guide && guide !== last?.guide) {
    setLast({ guide, guideId });
  }
  const kept = last?.guideId === guideId ? last.guide : null;
  // Removed from here: the list is on its way, so nobody is told that the page is gone.
  if (guide === undefined || (removing && guide === null)) {
    return <DestinationPageLoading />;
  }
  const shown = guide ?? kept;
  if (!shown) {
    return <PageGone />;
  }
  return (
    <LoadedPage
      gone={guide ? null : <PageGone />}
      guide={shown}
      key={guideId}
      onRemoved={() => router.push(DESTINATION_PAGES)}
      onRemoving={setRemoving}
    />
  );
}
