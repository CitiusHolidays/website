"use client";

import { CustomerInviteList } from "./CustomerInviteList";
import { JobCardSection } from "./JobCardSection";
import { useCustomerInvites } from "./useCustomerInvites";
import { useTripAccess } from "./useTripAccess";

/** Customer app invites, for people who have no Traveller app tab. The others find them there. */
export function JobCardCustomerInvites({ jobCardId }: { jobCardId: string }) {
  const invites = useCustomerInvites(jobCardId);
  const access = useTripAccess(jobCardId);
  const others = (access?.open.length ?? 0) + (access?.taken.length ?? 0);
  if (!invites || invites.rows.length + others === 0) {
    return null;
  }
  return (
    <JobCardSection help={invites.help} id="customer-invites" title="Customer app invites">
      <CustomerInviteList access={access} invites={invites} jobCardId={jobCardId} />
    </JobCardSection>
  );
}
