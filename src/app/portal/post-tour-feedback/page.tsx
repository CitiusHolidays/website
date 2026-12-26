import { Suspense } from "react";
import PortalNavigationPalette from "@/components/portal/PortalNavigationPalette";
import { FeedbackLoadingPanel } from "@/components/portal/postTour/FeedbackLoadingPanel";
import PostTourFeedbackWorkspace from "@/components/portal/postTour/PostTourFeedbackWorkspace";

export const metadata = { title: "Post-tour feedback | Citius Connect" };

/** The Job Card and view come from the address: `?jobCardId=&view=`, or `?reportId=` in an alert. */
export default function PostTourFeedbackPage() {
  return (
    <PortalNavigationPalette>
      <Suspense fallback={<FeedbackLoadingPanel />}>
        <PostTourFeedbackWorkspace />
      </Suspense>
    </PortalNavigationPalette>
  );
}
