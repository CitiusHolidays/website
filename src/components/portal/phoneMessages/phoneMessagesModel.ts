import type { api } from "@convex/_generated/api";
import { PHONE_CHANNEL_NAMES, phoneMessageQuestion } from "@convex/lib/phoneMessageWording";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { indiaDay, indiaTime } from "@/lib/portal/paymentLinkPresentation";
import type { RecordFact, RecordFieldSpec } from "../record/RecordSection";
import type { RecordValues } from "../record/recordSave";

/** What staff read about one traveller's agreement to phone messages, and what a new one takes. */

type Functions = typeof api.customerPhoneAgreements;
export type Agreement = NonNullable<FunctionReturnType<Functions["getForTraveller"]>>;
type RecordArgs = FunctionArgs<Functions["recordForTraveller"]>;
type How = RecordArgs["how"];

const HOW_WORDS = {
  email: "Email",
  in_person: "In person",
  message: "Message on their phone",
  phone_call: "Phone call",
} as const satisfies Record<How, string>;
const HOWS = ["phone_call", "in_person", "message", "email"] as const satisfies readonly How[];
const CLOCK = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;

const PLACE_WORDS = new Map<string, string>([
  ["account_profile", "They ticked it in their account"],
  ["phone_reply", "They replied START"],
  ...HOWS.map((how) => [`staff_${how}`, HOW_WORDS[how]] as const),
]);

const PROBLEM_WORDS = {
  country_code_missing:
    "The cell number has no country code, so messages cannot go to it. Edit the traveller to add it.",
  country_not_covered: "Messages cannot go to phones in this country. Invites go by email.",
  no_number: "Add the traveller's cell number first. Until then invites go by email.",
} as const;

/** The one line that says how things stand, or "" when the facts do. */
export function standingText({ channel, isMinor, problem, state }: Agreement) {
  if (problem !== null || channel === null) {
    return problem === null ? "" : PROBLEM_WORDS[problem];
  }
  if (state === "agreed") {
    return "";
  }
  if (isMinor) {
    return "A minor cannot agree to messages. Their guardian can, for their own number.";
  }
  return state === "stopped"
    ? "Someone on this number asked for no more messages, so invites go by email. Only a new yes from the traveller changes that."
    : "No agreement yet, so invites go by email.";
}

export function agreementFacts({ channel, given, phoneEnding, state }: Agreement): RecordFact[] {
  if (state !== "agreed" || channel === null || !given) {
    return [];
  }
  return [
    {
      id: "channel",
      label: "Agreed to",
      value: `${PHONE_CHANNEL_NAMES[channel]}, on the number ending ${phoneEnding}`,
    },
    {
      id: "at",
      label: "When they said yes",
      value: `${indiaDay(given.at)}, ${indiaTime(given.at)}`,
    },
    { id: "how", label: "How they told us", value: PLACE_WORDS.get(given.place) ?? given.place },
    { id: "by", label: "Recorded by", value: given.recordedByName ?? "The traveller themselves" },
  ];
}

const howField: RecordFieldSpec = {
  label: "How they told us",
  name: "how",
  options: [
    { label: "Choose…", value: "" },
    ...HOWS.map((how) => ({ label: HOW_WORDS[how], value: how })),
  ],
  required: true,
  type: "select",
};

export const stopFields: readonly RecordFieldSpec[] = [howField];

export function yesFields(fullName: string): readonly RecordFieldSpec[] {
  return [
    {
      label: "Who said yes",
      name: "who",
      options: [
        { label: "Choose…", value: "" },
        { label: `${fullName} themselves`, value: "traveller" },
      ],
      required: true,
      type: "select",
    },
    howField,
    { label: "Day they said it", name: "day", required: true, type: "date" },
    { label: "Time in India, as 16:20", name: "time", required: true },
  ];
}

const howOf = (value: string | undefined) => HOWS.find((how) => how === value);

export function readStop({ how: chosen }: RecordValues) {
  const how = howOf(chosen);
  return how ? { how } : { fieldErrors: { how: "Choose how they told us." } };
}

/** What was typed about a yes, or what is wrong with it. */
export function readYes(
  values: RecordValues,
  now: number
): { agreedAt: number; how: How } | { fieldErrors: Record<string, string> } {
  const how = howOf(values.how);
  const time = values.time?.trim() ?? "";
  const agreedAt = CLOCK.test(time)
    ? Date.parse(`${values.day}T${time.padStart(5, "0")}:00+05:30`)
    : Number.NaN;
  const fieldErrors: Record<string, string> = {};
  if (values.who !== "traveller") {
    fieldErrors.who = "Only the traveller's own yes counts. Ask them first.";
  }
  if (!how) {
    fieldErrors.how = "Choose how they told us.";
  }
  if (!values.day) {
    fieldErrors.day = "Choose the day.";
  } else if (!CLOCK.test(time)) {
    fieldErrors.time = "Write the time as 16:20.";
  } else if (!(agreedAt <= now)) {
    fieldErrors.time = "This time is still to come.";
  }
  return how && Object.keys(fieldErrors).length === 0 ? { agreedAt, how } : { fieldErrors };
}

export function helpText({ canRecord, channel, isMinor, state }: Agreement) {
  if (!canRecord || channel === null) {
    return;
  }
  if (state === "agreed") {
    return "Withdrawing stops messages to everyone who uses this number.";
  }
  return isMinor ? undefined : `Ask first: ${phoneMessageQuestion(channel)}`;
}
