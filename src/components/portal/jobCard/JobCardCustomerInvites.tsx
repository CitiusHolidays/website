"use client";

import { CustomerInviteList } from "./CustomerInviteList";
import { JobCardSection } from "./JobCardSection";
import { useCustomerInvites } from "./useCustomerInvites";

/** Customer app invites, for people who have no Traveller app tab. The others find them there. */
export function JobCardCustomerInvites({ jobCardId }: { jobCardId: string }) {
  const invites = useCustomerInvites(jobCardId);
  if (!invites || invites.rows.length === 0) {
    return null;
  }
  return (
    <JobCardSection help={invites.help} id="customer-invites" title="Customer app invites">
      <CustomerInviteList invites={invites} jobCardId={jobCardId} />
    </JobCardSection>
  );
}
