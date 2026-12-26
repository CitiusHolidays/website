"use client";

import { api } from "@convex/_generated/api";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { lateView } from "@/components/portal/lateView";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { JobCardPageBodyProps } from "./JobCardDocument";
import { JobCardPageLoading } from "./JobCardPageLoading";
import { jobCardPageCode } from "./jobCardPageCode";
import { JOB_CARDS_HREF } from "./jobCardPageModel";
import { goBackToList } from "./returnToJobCards";

const JobCardPageBody = lateView<JobCardPageBodyProps>({
  FromServer: dynamic(() => import("./JobCardDocument"), { loading: () => <JobCardPageLoading /> }),
  Loading: JobCardPageLoading,
  late: jobCardPageCode,
});

export default function JobCardCommandCenter({ jobCardId }: { jobCardId: string }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  // Once the card is gone this read refuses, which would replace the page with an error.
  const payload = useQuery(api.crm.jobCards.getCommandCenter, deleting ? "skip" : { jobCardId });
  const runDelete = async (command: () => Promise<void>) => {
    setDeleting(true);
    try {
      await command();
    } catch (error) {
      setDeleting(false);
      throw error;
    }
    if (!goBackToList()) {
      router.push(JOB_CARDS_HREF);
    }
  };
  return (
    <JobCardPageBody
      deleting={deleting}
      jobCardId={jobCardId}
      onDelete={runDelete}
      payload={payload}
    />
  );
}
