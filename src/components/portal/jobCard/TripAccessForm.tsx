// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useState } from "react";
import { Textarea } from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { SidePanelForm } from "@/components/portal/record/SidePanelForm";
import { Checkbox } from "@/components/ui/application-checkbox";
import { useSignedInQuery } from "@/lib/portal/signedInQuery";
import type { OpenAccess, TakenAccess } from "./useTripAccess";

const MAX_REASON = 240;

export type AccessChange =
  | { kind: "give"; person: TakenAccess }
  | { kind: "take"; person: OpenAccess };

const nameList = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** `names`: everyone who loses the trip, from the server. One person can have two logins. */
function takeHelp({ fromInvite }: OpenAccess, names: string[] | null | undefined) {
  if (names === undefined) {
    return "Checking who loses the trip…";
  }
  if (names === null) {
    return "This person no longer has the trip. There is nothing to take away.";
  }
  const everyone = nameList.format(names);
  const closes = fromInvite
    ? `${everyone} can't open the trip again, in the app or on the website. An unused invite ends too.`
    : `${everyone} can't open the trip again. Sales cannot let them in until it is given back.`;
  return `${closes} What is already on their screen stays there until they load it again. A payment page they have open can still be paid until you cancel the link.`;
}

function giveHelp({ name, reason, wrongPerson }: TakenAccess) {
  const taken = reason ? `Taken away because: ${reason}` : "";
  return wrongPerson
    ? `This lets in the account that opened ${name}'s invite. ${taken}`.trim()
    : `The trip opens for ${name} again. ${taken}`.trim();
}

/** Takes a customer's trip away or gives it back, with the reason, in the side panel. */
export function TripAccessForm({
  change,
  focusAfter,
  onClose,
  open,
}: {
  change: AccessChange;
  focusAfter: (saved: boolean) => HTMLElement | null;
  onClose: () => void;
  open: boolean;
}) {
  const takeAway = useMutation(api.customerTripAccess.takeAway);
  const giveBack = useMutation(api.customerTripAccess.giveBack);
  const toast = usePortalToast();
  const [reason, setReason] = useState("");
  const [wrongPerson, setWrongPerson] = useState(false);
  const { kind, person } = change;
  const names = useSignedInQuery(
    api.customerTripAccess.whoLosesTrip,
    change.kind === "take" ? { tripId: change.person.tripId, wrongPerson } : "skip"
  );
  const save = async () => {
    if (kind === "take") {
      const closed = await takeAway({ reason, tripId: change.person.tripId, wrongPerson });
      toast.success(`${nameList.format(closed)} can no longer open this trip`);
      return;
    }
    const { opened } = await giveBack({ holdId: change.person.holdId, reason });
    toast.success(
      opened > 0
        ? `${person.name} can open this trip again`
        : `${person.name} can be invited again. Send them a new invite`
    );
  };
  return (
    <SidePanelForm
      danger={kind === "take"}
      focusAfter={focusAfter}
      help={kind === "take" ? takeHelp(change.person, names) : giveHelp(change.person)}
      onClose={onClose}
      open={open}
      save={kind === "take" && !names ? undefined : save}
      saveLabel={kind === "take" ? "Take access away" : "Give access back"}
      savingLabel={kind === "take" ? "Taking it away…" : "Giving it back…"}
      title={
        kind === "take"
          ? `Take the trip away from ${person.name}?`
          : `Give the trip back to ${person.name}?`
      }
      unsaved={reason.trim() !== "" || wrongPerson}
    >
      <Textarea
        fieldKey="reason"
        help="Kept with this trip for staff. The customer does not see it."
        label="Reason"
        maxLength={MAX_REASON}
        onChange={setReason}
        required
        value={reason}
      />
      {kind === "take" && change.person.fromInvite ? (
        <Checkbox
          checked={wrongPerson}
          className="-ml-3 min-h-11 items-start pr-3 text-brand-dark text-sm"
          controlClassName="mx-3"
          onCheckedChange={setWrongPerson}
        >
          Somebody else opened this invite. Shut out only that account, so {person.name} can be
          invited again.
        </Checkbox>
      ) : null}
    </SidePanelForm>
  );
}
