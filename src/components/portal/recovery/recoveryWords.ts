import type { api } from "@convex/_generated/api";
import type { RecoveryKind } from "@convex/crm/recoveryKinds";
import type { FunctionReturnType } from "convex/server";

export type StuckWork = FunctionReturnType<typeof api.crm.recovery.list>["page"][number];
export type FailedEmail = FunctionReturnType<typeof api.crm.emailRetry.listFailed>["page"][number];
type FailureReason = FailedEmail["failures"][number]["reason"];

/** What a press on the row's button does. */
export type RecoveryRetry =
  | Exclude<StuckWork["retry"], null>
  | { count: number; eventId: string; kind: "email" };

export interface RecoveryRow {
  /** What the person can do, in one line. */
  advice: string;
  href: string | null;
  id: string;
  linkLabel: string;
  retry: RecoveryRetry | null;
  /** On its way again: nothing to press and nothing to do. */
  running: boolean;
  title: string;
  updatedAt: number;
  /** What happened. */
  words: string;
}

export const KIND_LABELS = {
  email: "Email",
  exports: "Exports",
  imports: "Imports",
  job_card_clean_up: "Job Card clean-up",
  passport_clean_up: "Passport clean-up",
  reminders: "Reminders",
} satisfies Record<RecoveryKind, string>;

/** What a count of one kind holds, as the server gives it. */
export interface StuckCount {
  complete: boolean;
  count: number;
  kind: RecoveryKind;
}

/** "Email (2)", or "Email (2+)" when older work was not looked at. */
export function kindLabel(kind: RecoveryKind, counts: readonly StuckCount[] | undefined) {
  const found = counts?.find((one) => one.kind === kind);
  return found
    ? `${KIND_LABELS[kind]} (${found.count}${found.complete || found.count === 0 ? "" : "+"})`
    : KIND_LABELS[kind];
}

const kindList = new Intl.ListFormat("en-GB", { type: "conjunction" });
/** What this person sees of each kind, which for some kinds is only their own work. */
const WATCHED_WORDS = {
  email: "email about updates that were also for you",
  exports: "your exports",
  imports: "your imports",
  job_card_clean_up: "the clean-up of Job Cards you deleted",
  passport_clean_up: "passport clean-up",
  reminders: "the daily reminders",
} satisfies Record<RecoveryKind, string>;

/** Said once for every kind the person may see. */
export function allClearWords(counts: readonly StuckCount[]) {
  const recent = counts.every(({ complete }) => complete) ? "" : " recent";
  const kinds = kindList.format(counts.map(({ kind }) => WATCHED_WORDS[kind]));
  return `Nothing${recent} you can see here is stuck. This page watches ${kinds}.`;
}

/** Said only when the server looked through everything of the kind. */
export const NOTHING_WORDS = {
  email: "No email about an update that was also for you failed.",
  exports: "None of your exports is stuck.",
  imports: "None of your imports is stuck.",
  job_card_clean_up: "Every Job Card you deleted is cleaned up.",
  passport_clean_up: "No temporary passport file is stuck in Google Drive.",
  reminders: "The daily reminders are running.",
} satisfies Record<RecoveryKind, string>;

const figure = (count: number) => count.toLocaleString("en-IN");
const counted = (count: number, one: string, many: string) =>
  `${figure(count)} ${count === 1 ? one : many}`;

const SHEET_LABELS = new Map([
  ["exceptions", "Passport exceptions"],
  ["insurance", "Insurance"],
  ["passenger", "Passenger"],
  ["passport", "Passport"],
  ["rooming", "Rooming"],
  ["traveller", "Traveller Master"],
  ["visa", "Visa"],
]);

function exportTitle(subject: string | null) {
  const [jobCode = "", kind = ""] = (subject ?? "").split(" ");
  return `${SHEET_LABELS.get(kind) ?? "Spreadsheet"} export for ${jobCode}`;
}

function stuckWords(kind: RecoveryKind, item: StuckWork) {
  const { count, state, subject, total } = item;
  const stopped = state === "stopped" ? "It stopped without finishing. " : "";
  switch (kind) {
    case "imports":
      return {
        advice: "Import the same sheet again on the Job Card. Saved rows are not saved twice.",
        linkLabel: "Open the Job Card",
        title: `Import for ${subject}`,
        words: `${stopped}${figure(count)} of ${counted(total ?? count, "row", "rows")} not saved yet.`,
      };
    case "exports":
      return {
        advice: "Try again makes the same sheet. Download it from the export window.",
        linkLabel: "Open the Job Card",
        title: exportTitle(subject),
        words: `${stopped || "It failed. "}${counted(count, "row was", "rows were")} ready.`,
      };
    case "job_card_clean_up":
      return {
        advice: "The Job Card is gone from every list. Tell an Admin, who can finish the rest.",
        linkLabel: "Open Job Cards",
        title: `Clean-up of ${subject}`,
        words: `${stopped || "It failed. "}${counted(count, "record was", "records were")} removed before that.`,
      };
    case "reminders":
      return {
        advice:
          state === "used_up"
            ? "It was tried three times. The next daily run starts afresh; tell an Admin if that fails too."
            : "Try again goes on where it stopped. Nobody is reminded twice.",
        linkLabel: "Open Settings",
        title: "Daily reminders",
        words: `${stopped || "They failed. "}${counted(count, "record was", "records were")} checked before that.`,
      };
    default:
      return {
        advice:
          "Try again gives it to the daily clean-up. If it comes back, delete the file in Google Drive and say so in Settings.",
        linkLabel: "Open Settings",
        title: "Temporary passport file in Google Drive",
        words: `Google Drive refused to delete it ${counted(count, "time", "times")}.`,
      };
  }
}

export function stuckRow(kind: RecoveryKind, item: StuckWork): RecoveryRow {
  const { href, id, retry, updatedAt } = item;
  return { href, id, retry, running: false, updatedAt, ...stuckWords(kind, item) };
}

const REASON_WORDS = {
  address_refused: "the email service refused the address",
  could_not_prepare: "the message could not be made",
  may_have_arrived: "the email service did not answer, so it may have arrived",
  not_set_up: "email is not set up here",
  service_busy: "the email service was busy",
  service_error: "the email service had a problem",
  switched_off: "CRM email was switched off",
  waited_too_long: "it waited more than a day, so it was dropped",
} satisfies Record<FailureReason, string>;

const FIRST_STEPS = {
  address_refused:
    "Check their address in the Team Directory first. If it is wrong, tell them yourself.",
  could_not_prepare: "Check that the record is still there.",
  may_have_arrived: "Ask them first.",
  not_set_up: "Ask an Admin to set email up first.",
  service_busy: "",
  service_error: "",
  switched_off: "Ask an Admin to switch CRM email on first.",
  waited_too_long: "",
} satisfies Record<FailureReason, string>;

const NO_RETRY = {
  address_changed: "Their address has changed since, so it is not sent again. Tell them yourself.",
  may_have_arrived:
    "It is not sent again, because it could arrive twice. Ask them if they have it.",
  nobody: "Nobody it was for may get it any more. There is nothing to do.",
  off: "Sending again is switched off. An Admin can switch it on in Settings.",
  sending: "It is on its way again.",
  too_old:
    "It is more than a week old, so it is not sent again. They have it in their notifications.",
  used: "It was already sent again once. Tell them yourself.",
} satisfies Record<Exclude<FailedEmail["retry"]["state"], "ready">, string>;

const people = (count: number) => counted(count, "person", "people");

export function emailRow(email: FailedEmail): RecoveryRow {
  const { count, state } = email.retry;
  const first = email.failures.map(({ reason }) => FIRST_STEPS[reason]).find(Boolean) ?? "";
  const reasons = email.failures.map(
    ({ count: failed, reason }) => `${people(failed)}: ${REASON_WORDS[reason]}`
  );
  return {
    advice:
      state === "ready"
        ? `${first} Send again goes once, to ${people(count)} who may still get it.`.trim()
        : NO_RETRY[state],
    href: email.href,
    id: email.eventId,
    linkLabel: "Open the record",
    retry: state === "ready" ? { count, eventId: email.eventId, kind: "email" } : null,
    running: state === "sending",
    title: email.title,
    updatedAt: email.updatedAt,
    words: reasons.length > 0 ? `Not sent to ${reasons.join("; ")}.` : "Sending again.",
  };
}
