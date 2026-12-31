"use client";

import { api } from "@convex/_generated/api";
import { PHONE_MESSAGE_WORDING } from "@convex/lib/phoneMessageWording";
import { useMutation } from "convex/react";
import { mapMutationError } from "@/lib/portal/runMutation";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { RecordSection } from "../record/RecordSection";
import type { RecordSave } from "../record/recordSave";
import type { RecordWorkspace } from "../record/recordTypes";
import {
  type Agreement,
  agreementFacts,
  helpText,
  readStop,
  readYes,
  standingText,
  stopFields,
  yesFields,
} from "./phoneMessagesModel";

const TITLE = "Phone messages";
const INDIA_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function emptyYes() {
  const [day = "", clock = ""] = new Date(Date.now() + INDIA_OFFSET_MS).toISOString().split("T");
  return { day, how: "", time: clock.slice(0, 5), who: "" };
}

interface SectionProps {
  fullName: string;
  id: string;
  toast: RecordWorkspace["toast"];
}

/** Whether this traveller agreed to phone messages. Not there while those are switched off. */
export function PhoneMessagesSection(props: SectionProps) {
  const agreement = useTrackedQuery(api.customerPhoneAgreements.getForTraveller, {
    travellerId: props.id,
  });
  return agreement ? <Agreed {...props} agreement={agreement} /> : null;
}

function Agreed({ agreement, fullName, id, toast }: SectionProps & { agreement: Agreement }) {
  const record = useMutation(api.customerPhoneAgreements.recordForTraveller);
  const withdraw = useMutation(api.customerPhoneAgreements.withdrawForTraveller);
  const { canRecord, channel, isMinor, phoneEnding, state } = agreement;
  const reach = canRecord && channel && phoneEnding ? { channel, phoneEnding } : null;

  const send = async (work: () => Promise<null>, done: string) => {
    try {
      await work();
      toast.success(done);
      return { ok: true as const };
    } catch (error) {
      return { error: mapMutationError(error, "Unable to save."), ok: false as const };
    }
  };
  const saveYes: RecordSave = async (patch, opened) => {
    const read = readYes({ ...opened, ...patch }, Date.now());
    if ("fieldErrors" in read || !reach) {
      return { fieldErrors: "fieldErrors" in read ? read.fieldErrors : {}, ok: false };
    }
    return await send(
      () => record({ ...read, ...reach, travellerId: id, wording: PHONE_MESSAGE_WORDING }),
      "Agreement recorded"
    );
  };
  const saveStop: RecordSave = async (patch, opened) => {
    const { fieldErrors, how } = {
      fieldErrors: {},
      how: undefined,
      ...readStop({ ...opened, ...patch }),
    };
    if (!(how && reach)) {
      return { fieldErrors, ok: false };
    }
    return await send(
      () => withdraw({ how, phoneEnding: reach.phoneEnding, travellerId: id }),
      "Phone messages stopped"
    );
  };

  const yes = { actionLabel: "Record a yes", fields: yesFields(fullName), save: saveYes };
  const stop = { actionLabel: "Withdraw", fields: stopFields, save: saveStop, values: { how: "" } };
  let edit: typeof stop | (typeof yes & { values: ReturnType<typeof emptyYes> }) | undefined;
  if (reach && state === "agreed") {
    edit = stop;
  } else if (reach && !isMinor) {
    edit = { ...yes, values: emptyYes() };
  }
  const standing = standingText(agreement);
  return (
    <RecordSection
      edit={edit}
      facts={agreementFacts(agreement)}
      help={helpText(agreement)}
      // The form of one state never opens in the other.
      key={state}
      title={TITLE}
    >
      {standing ? <p className="text-brand-muted text-sm">{standing}</p> : null}
    </RecordSection>
  );
}
