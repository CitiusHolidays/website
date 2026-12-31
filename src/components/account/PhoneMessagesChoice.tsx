"use client";

import { api } from "@convex/_generated/api";
import type { PhoneChannel } from "@convex/lib/phoneCountries";
import { PHONE_MESSAGE_WORDING, phoneMessageWords } from "@convex/lib/phoneMessageWording";
import { readPhoneNumber } from "@convex/lib/phoneNumber";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useId, useState } from "react";
import { Checkbox } from "@/components/ui/application-checkbox";
import { tripsInWords } from "./phoneMessageTrips";

const TYPING_PAUSE_MS = 400;

/** What the person chose for one number. It counts only for that number, and once it is saved. */
export interface PhoneMessagesAnswer {
  kind: "agree" | "stop";
  phone: string;
  save: () => Promise<null>;
}

type Mine = NonNullable<FunctionReturnType<typeof api.customerPhoneAgreements.getMine>>;

function PhoneMessagesTick({
  channel,
  checked,
  disabled,
  onChange,
  words,
}: {
  channel: PhoneChannel;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  /** The trips it is for. */
  words: string;
}) {
  const id = useId();
  const { ask, stop } = phoneMessageWords(channel, words);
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
const REMINDERS_STOPPED =
  "Your day plan reminders to this number are off, and this tick leaves them off. Switch them on again for each trip under Journeys.";

const sameNumber = (left: string, right: string) => {
  const [one, other] = [readPhoneNumber(left), readPhoneNumber(right)];
  return one.kind === "international" && other.kind === "international"
    ? one.number === other.number
    : left.trim() === right.trim();
};

function useAfterPause(typed: string) {
  const [value, setValue] = useState(typed);
  useEffect(() => {
    const timer = setTimeout(() => setValue(typed), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  return value;
}

function Note({ children }: { children: string }) {
  return <p className="mt-3 text-[var(--account-muted)] text-xs leading-5">{children}</p>;
}

/** The ticks for one number: one for the trips whose yes counts, one for those still without. */
function Ticks({
  answer,
  disabled,
  mine: { agreed, channel, onOtherNumber, open, remindersStopped },
  onAnswer,
  phone,
}: {
  answer: PhoneMessagesAnswer | null;
  disabled: boolean;
  mine: Mine & { channel: PhoneChannel };
  onAnswer: (answer: PhoneMessagesAnswer | null) => void;
  phone: string;
}) {
  const choose = useMutation(api.customerPhoneAgreements.chooseMine);
  const all = [...agreed, ...open];
  const stopping = answer?.kind === "stop";
  const stop = () => choose({ choice: { kind: "stop" }, phone, wording: PHONE_MESSAGE_WORDING });
  const agree = () =>
    choose({
      choice: { channel, kind: "agree", travellerIds: open.map(({ travellerId }) => travellerId) },
      phone,
      wording: PHONE_MESSAGE_WORDING,
    });
  return (
    <div className="mt-3">
      {agreed.length > 0 ? (
        <PhoneMessagesTick
          channel={channel}
          checked={!stopping}
          disabled={disabled}
          onChange={(checked) => onAnswer(checked ? null : { kind: "stop", phone, save: stop })}
          words={tripsInWords(agreed, all)}
        />
      ) : null}
      {open.length > 0 && !stopping ? (
        <PhoneMessagesTick
          channel={channel}
          checked={answer?.kind === "agree"}
          disabled={disabled}
          onChange={(checked) => onAnswer(checked ? { kind: "agree", phone, save: agree } : null)}
          words={tripsInWords(open, all)}
        />
      ) : null}
      {onOtherNumber ? <Note>{SOME_OTHER_NUMBER}</Note> : null}
      {remindersStopped ? <Note>{REMINDERS_STOPPED}</Note> : null}
    </div>
  );
}

/**
 * Under a signed-in person's own phone field: whether messages about their trips may go to it. A
 * tick shows exactly the trips whose yes counts. A trip without one asks for itself, never ticked
 * beforehand, and a new number starts without an answer.
 */
export function PhoneMessagesChoice({
  answer,
  disabled,
  onAnswer,
  phone: typed,
  savedPhone,
}: {
  answer: PhoneMessagesAnswer | null;
  disabled: boolean;
  onAnswer: (answer: PhoneMessagesAnswer | null) => void;
  phone: string;
  /** The number in their profile now. A yes on it ends when another one is saved. */
  savedPhone: string;
}) {
  const phone = useAfterPause(typed);
  const mine = useQuery(api.customerPhoneAgreements.getMine, { phone });
  const former = useQuery(
    api.customerPhoneAgreements.getMine,
    sameNumber(phone, savedPhone) ? "skip" : { phone: savedPhone }
  );
  if (!mine || phone !== typed) {
    return null;
  }
  const { channel, problem } = mine;
  const otherwise = problem === null ? OTHER_NUMBER : PROBLEM_WORDS[problem];
  return (
    <>
      {former && former.agreed.length > 0 ? (
        <Note>
          {`Saving this ends messages about ${tripsInWords(former.agreed)} and day plan reminders to your old number, for everyone who uses it.`}
        </Note>
      ) : null}
      {problem === null && channel !== null ? (
        <Ticks
          answer={answer?.phone === phone ? answer : null}
          disabled={disabled}
          mine={{ ...mine, channel }}
          onAnswer={onAnswer}
          phone={phone}
        />
      ) : null}
      {otherwise && channel === null ? <Note>{otherwise}</Note> : null}
    </>
  );
}
