// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import type { ReactNode } from "react";
import { CustomerInviteList } from "@/components/portal/jobCard/CustomerInviteList";
import { inviteTravellers, travellers } from "@/components/portal/jobCard/inviteStates";
import {
  type CustomerInvites,
  useCustomerInvites,
} from "@/components/portal/jobCard/useCustomerInvites";
import { useTripAccess } from "@/components/portal/jobCard/useTripAccess";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { PartFrame } from "../../PartFrame";
import { PartNotice, PartWaiting } from "../../PartNotice";
import { usePartPlace } from "../../partPlace";
import { TravellersSeeTrip } from "../../TravellersSeeTrip";
import { InviteDialog } from "./InviteDialog";
import { InviteScreen } from "./InviteScreen";
import { inviteLetter, isAppOff, isForbidden, MOST_AT_ONCE } from "./inviteWords";
import { type EmailPreview, useEmailPreview, useInviteSending } from "./useInviteEmails";

const HELP = "By email. WhatsApp and RCS are not set up yet. Travellers under 18 are not invited.";
const NO_ROWS: CustomerInvites["rows"] = [];
const nothing = () => undefined;

/** Why nobody can be emailed now, and what still works. */
function NoEmail({ canInvite, preview }: { canInvite: boolean; preview: EmailPreview }) {
  const { jobCardId, page } = usePartPlace();
  const { paused, refused } = preview;
  const links = canInvite ? "You can still make links here and send them yourself." : "";
  let notice: { body: ReactNode; title: string } | null = null;
  if (paused) {
    notice = { body: links, title: "Invite emails are switched off" };
  } else if (refused && isAppOff(refused)) {
    notice = {
      body: page ? (
        // The switch is on another page here.
        <TravellersSeeTrip inNotice jobCardId={jobCardId} using={null} />
      ) : (
        "Turn on “Travellers see this trip” under the list, then invite them."
      ),
      title: "Travellers do not see this trip yet",
    };
  } else if (refused && isForbidden(refused)) {
    notice = {
      body: `Emails go out for the whole trip, so they are open to people who work on the whole Job Card. ${links}`,
      title: "You cannot email these invites",
    };
  } else if (refused) {
    notice = { body: links, title: "Who can be emailed could not be read" };
  }
  return notice ? (
    <div className="mb-4">
      <PartNotice title={notice.title}>{notice.body}</PartNotice>
    </div>
  ) : null;
}

/** The email on the phone, to someone it could go to. */
function useLetter(jobCardId: string, fullName: string | undefined) {
  const card = useQuery(api.crm.jobCards.getCommandCenter, { jobCardId });
  const today = useActiveLocalReferenceDate(true);
  if (!(card && fullName)) {
    return null;
  }
  const { destination, travelEndDate, travelStartDate } = card.jobCard;
  return inviteLetter(
    { destination: destination ?? "", end: travelEndDate ?? "", start: travelStartDate ?? "" },
    fullName,
    today
  );
}

/** Who uses the app, and inviting everyone else by email or with a link. */
export default function InvitesPart() {
  const { jobCardId } = usePartPlace();
  const invites = useCustomerInvites(jobCardId);
  const access = useTripAccess(jobCardId);
  const others = (access?.open.length ?? 0) + (access?.taken.length ?? 0);
  const preview = useEmailPreview(jobCardId);
  const rows = invites?.rows ?? NO_ROWS;
  const sending = useInviteSending(jobCardId, rows, preview);
  const skips = preview.paused ? null : preview.skips;
  const people = inviteTravellers(rows, skips);
  const notInvited = people.filter(({ group }) => group === "open");
  const ready = notInvited.filter(({ canEmail }) => canEmail);
  const reader = ready[0] ?? people.find(({ row }) => row.inviteBlockedReason === null);
  const letter = useLetter(jobCardId, reader?.fullName);
  const first = Math.min(ready.length, MOST_AT_ONCE);
  return (
    <PartFrame
      help={HELP}
      main={
        ready.length > 0
          ? {
              id: "invite",
              label:
                first < ready.length
                  ? `Invite ${first} of ${travellers(ready.length)}`
                  : `Invite ${travellers(first)}`,
              onSelect: () => sending.ask(notInvited, nothing),
            }
          : null
      }
      phone={<InviteScreen letter={letter} nobody={Boolean(invites) && !reader} />}
    >
      {invites ? null : <PartWaiting />}
      {invites && rows.length === 0 ? (
        <p className="text-brand-muted text-sm">This trip has no travellers to invite yet.</p>
      ) : null}
      {invites && rows.length + others > 0 ? (
        <>
          <NoEmail canInvite={invites.canInvite} preview={preview} />
          <CustomerInviteList
            access={access}
            emails={{ ask: sending.ask, skips, waiting: preview.waiting }}
            invites={invites}
            jobCardId={jobCardId}
          />
        </>
      ) : null}
      <InviteDialog paused={preview.paused} sending={sending} />
    </PartFrame>
  );
}
