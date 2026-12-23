"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import PortalNavigationPalette from "@/components/portal/PortalNavigationPalette";
import JobCardCommandCenter from "./JobCardCommandCenter";

/**
 * Reads the Job Card's id in the browser. A page that waits for it on the server is no part of what a
 * link fetches ahead, so a press would show the placeholder first and the Job Card 300 ms later.
 */
export default function JobCardPage() {
  const params = useParams<{ jobCardId: string }>();
  // A page that was left stays mounted while the address already names another one.
  const [jobCardId] = useState(params.jobCardId);
  return (
    <PortalNavigationPalette>
      <JobCardCommandCenter jobCardId={jobCardId} />
    </PortalNavigationPalette>
  );
}
