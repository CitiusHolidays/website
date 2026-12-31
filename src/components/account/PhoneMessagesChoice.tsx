"use client";

import { api } from "@convex/_generated/api";
import type { PhoneChannel } from "@convex/lib/phoneCountries";
import { PHONE_MESSAGE_WORDING, phoneMessageWords } from "@convex/lib/phoneMessageWording";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useId, useState } from "react";
import { Checkbox } from "@/components/ui/application-checkbox";

const TYPING_PAUSE_MS = 400;

/** What the person chose for one number. It counts only for that number, and once it is saved. */
export interface PhoneMessagesAnswer {
  agree: boolean;
  phone: string;
  save: () => Promise<null>;
}

function PhoneMessagesTick({
  channel,
  checked,
  disabled,
  onChange,
}: {
  channel: PhoneChannel;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const { ask, stop } = phoneMessageWords(channel);
  return (
    <>
      <Checkbox
        aria-describedby={id}
        checked={checked}
        className="account-focus min-h-11 items-start gap-3 rounded-sm py-2 text-[var(--account-ink)] text-sm leading-6"
        controlClassName="mt-0.5 border-[var(--account-muted)] group-data-[checked]:border-[var(--account-night)] group-data-[checked]:bg-[var(--account-night)]"
        disabled={disabled}
        onCheckedChange={onChange}
      >
        <span>{ask}</span>
      </Checkbox>
      <p className="pl-8 text-[var(--account-muted)] text-xs leading-5" id={id}>
        {stop}
      </p>
    </>
  );
}

const PROBLEM_WORDS = {
  country_code_missing:
    "Start your number with its country code, for example +91, to choose messages about your trip.",
  country_not_covered: "We cannot send messages to phones in this country.",
  no_number: "",
} as const;
const OTHER_NUMBER =
  "Citius has another number for your trip, so messages cannot go to this one. Contact us to change it.";
const SOME_OTHER_NUMBER =
  "Citius has another number for one of your trips. This covers the others.";

/**
 * Under a signed-in person's own phone field: whether messages about their trip may go to it. It is
 * never ticked before they chose, and a new number starts without an answer.
 */
export function PhoneMessagesChoice({
  answer,
  disabled,
  onAnswer,
  phone: typed,
}: {
  answer: PhoneMessagesAnswer | null;
  disabled: boolean;
  onAnswer: (answer: PhoneMessagesAnswer) => void;
  phone: string;
}) {
  const [phone, setPhone] = useState(typed);
  useEffect(() => {
    const timer = setTimeout(() => setPhone(typed), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const mine = useQuery(api.customerPhoneAgreements.getMine, { phone });
  const choose = useMutation(api.customerPhoneAgreements.chooseMine);
  if (!mine || phone !== typed) {
    return null;
  }
  const { agreed, channel, onOtherNumber, problem } = mine;
  if (problem !== null || channel === null) {
    const words = problem === null ? OTHER_NUMBER : PROBLEM_WORDS[problem];
    return words ? (
      <p className="mt-3 text-[var(--account-muted)] text-xs leading-5">{words}</p>
    ) : null;
  }
  return (
    <div className="mt-3">
      <PhoneMessagesTick
        channel={channel}
        checked={answer?.phone === phone ? answer.agree : agreed}
        disabled={disabled}
        onChange={(agree) =>
          onAnswer({
            agree,
            phone,
            save: () => choose({ agree, channel, wording: PHONE_MESSAGE_WORDING }),
          })
        }
      />
      {onOtherNumber ? (
        <p className="mt-1 pl-8 text-[var(--account-muted)] text-xs leading-5">
          {SOME_OTHER_NUMBER}
        </p>
      ) : null}
    </div>
  );
}
