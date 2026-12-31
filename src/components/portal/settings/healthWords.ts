import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export type Health = FunctionReturnType<typeof api.crm.health.lastWeek>;
type EmailFailure = Health["emails"]["failures"][number];
type Answers = Health["answers"][number];

export interface Figure {
  label: string;
  value: string;
}

/** Said for anything without a record: nothing written down is not the same as nothing wrong. */
const UNKNOWN = "Unknown";

const count = (value: number) => value.toLocaleString("en-IN");
const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} s`;

const EMAIL_NAMES = {
  account_deleted: "Account closed email",
  password_reset: "Password link",
  verification: "Email address check",
} satisfies Record<EmailFailure["purpose"], string>;

const ASK_AGAIN = {
  account_deleted: "The account is closed all the same. Nothing more is sent.",
  password_reset: "Ask the person to request a new password link.",
  verification: "Ask the person to sign in again, which sends a new email.",
} satisfies Record<EmailFailure["purpose"], string>;

/** What happened, and what comes before asking for a new email. */
const REASONS = {
  network_error: { what: "The email service could not be reached." },
  never_finished: {
    what: "Sending began and no end was written down, so the email may or may not have arrived.",
  },
  operator_suppressed: {
    first: "Switch this email on under Live controls first.",
    what: "This email is switched off, so it was not sent.",
  },
  provider_not_configured: {
    first: "A developer has to add the key of the email service first.",
    what: "The CRM has no key for the email service, so it was not sent.",
  },
  provider_rejected: {
    first: "Check the address on the staff record or booking first.",
    what: "The email service refused it.",
  },
  provider_unavailable: { what: "The email service was down." },
  rate_limited: { what: "Too many emails went out at the same time." },
  token_expired: { what: "The link ran out before the email could go." },
  unknown: {
    first: "If it happens again, tell a developer.",
    what: "The reason is unknown.",
  },
} satisfies Record<EmailFailure["reason"], { first?: string; what: string }>;

export function emailFailureWords({ count: times, purpose, reason }: EmailFailure) {
  const { what, ...before } = REASONS[reason];
  const first = "first" in before ? before.first : undefined;
  return {
    advice:
      first && purpose !== "account_deleted"
        ? `${first} ${ASK_AGAIN[purpose]}`
        : (first ?? ASK_AGAIN[purpose]),
    title: `${EMAIL_NAMES[purpose]}, ${times === 1 ? "once" : `${count(times)} times`}`,
    what,
  };
}

export function emailFigures({ notSent, sent, waiting }: Health["emails"]): Figure[] {
  const known = notSent + sent + waiting > 0;
  const figures = { "Not sent": notSent, "On the way": waiting, Sent: sent };
  return (["Sent", "On the way", "Not sent"] as const).map((label) => ({
    label,
    value: known ? count(figures[label]) : UNKNOWN,
  }));
}

export const ANSWER_NAMES = {
  concierge: "Citius Concierge",
  journeyPlanner: "Sacred Bharat journey planner",
} satisfies Record<Answers["feature"], string>;

function factsValue({ finished, withFacts, withoutFacts }: Answers) {
  const known = withFacts + withoutFacts;
  if (known === 0) {
    return UNKNOWN;
  }
  const unknown = finished - known;
  return `${count(withFacts)} of ${count(known)}${unknown > 0 ? `, ${count(unknown)} unknown` : ""}`;
}

export function answerFigures(answers: Answers): Figure[] {
  const { failed, finished, slowMs, stopped, typicalMs } = answers;
  const known = failed + finished + stopped > 0;
  const orUnknown = (value: number) => (known ? count(value) : UNKNOWN);
  return [
    { label: "Answered", value: orUnknown(finished) },
    { label: "Failed", value: orUnknown(failed) },
    { label: "Stopped early", value: orUnknown(stopped) },
    { label: "Usual time", value: typicalMs === null ? UNKNOWN : seconds(typicalMs) },
    { label: "9 in 10 within", value: slowMs === null ? UNKNOWN : seconds(slowMs) },
    { label: "Looked up approved facts", value: factsValue(answers) },
  ];
}
