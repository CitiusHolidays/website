import type { api } from "@convex/_generated/api";
import type { RecoveryKind } from "@convex/crm/recoveryKinds";
import type { FunctionReturnType } from "convex/server";
import { SHEETS } from "@/components/portal/operations/sheetNames";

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
  /** In the list, when it is not what the button says: whose it is, and who can try it again. */
  standing?: string;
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
const TO_YOU = "emails to you (alone or with others)";
/** What this person sees of each kind, which for some kinds is only their own work. */
const WATCHED_WORDS = {
  email: TO_YOU,
  exports: "your exports",
  imports: "your imports",
  job_card_clean_up: "the clean-up of Job Cards you deleted",
  passport_clean_up: "passport clean-up",
  reminders: "the daily reminders",
} satisfies Record<RecoveryKind, string>;

/** For Admin and Directors, who also read what nobody else would. */
const WIDER_WATCHED_WORDS = {
  ...WATCHED_WORDS,
  exports: "your exports and those of deleted colleagues",
  imports: "your imports and those of deleted colleagues",
  job_card_clean_up: "the clean-up of Job Cards that you or a deleted colleague deleted",
} satisfies typeof WATCHED_WORDS;

/** Said once for every kind the person may see. `everyones`: they also read other people's work. */
export function allClearWords(counts: readonly StuckCount[], everyones: boolean) {
  const recent = counts.every(({ complete }) => complete) ? "" : " recent";
  const words = everyones ? WIDER_WATCHED_WORDS : WATCHED_WORDS;
  const kinds = kindList.format(
    counts.flatMap(({ kind }) =>
      kind === "email" && everyones ? ["emails to a single colleague", TO_YOU] : words[kind]
    )
  );
  return `Nothing${recent} here needs you. Problems with these show up on this page: ${kinds}.`;
}

const NOTHING_WORDS = {
  email: "No email to you, alone or with others, has failed.",
  exports: "None of your exports is stuck.",
  imports: "None of your imports is stuck.",
  job_card_clean_up: "Every Job Card you deleted is cleaned up.",
  passport_clean_up: "No temporary passport file is stuck in Google Drive.",
  reminders: "The daily reminders are running.",
} satisfies Record<RecoveryKind, string>;

const WIDER_NOTHING_WORDS = {
  ...NOTHING_WORDS,
  email: "No email to you has failed, alone or with others, and none to a single colleague.",
  exports: "None of your exports is stuck, and no deleted colleague left one.",
  imports: "None of your imports is stuck, and no deleted colleague left one.",
  job_card_clean_up: "Every Job Card that you or a deleted colleague deleted is cleaned up.",
} satisfies typeof NOTHING_WORDS;

/** Said only when the server looked through everything of the kind. */
export const nothingWords = (kind: RecoveryKind, everyones: boolean) =>
  (everyones ? WIDER_NOTHING_WORDS : NOTHING_WORDS)[kind];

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

/** The server writes a Job Card number, a space and the kind of sheet. */
const exportKindOf = (subject: string | null) => (subject ?? "").split(" ")[1] ?? "";

function exportTitle(subject: string | null) {
  const [jobCode = ""] = (subject ?? "").split(" ");
  return `${SHEET_LABELS.get(exportKindOf(subject)) ?? "Spreadsheet"} export for ${jobCode}`;
}

const IMPORT_AGAIN =
  "Import the same sheet again where you first did: in Operations, under Sheets on the trip's page, or on the Ticket Dashboard under More, Import Passengers.";
/**
 * For rows that were tried and not saved. What is kept does not say why: a guest's other passport
 * number, a missing Travel Batch or a connection that failed. So it must hold for each of them, and
 * only the import says which: some reasons before the upload, the others in its report.
 */
const PUT_RIGHT =
  "If a row is not saved again, the reason is beside it, in the check before the upload or in the report after it. Put that right, then import once more.";
/** Only the passenger list has a window that shows a sheet made here. The trip makes every kind afresh. */
function exportAdvice(exportKind: string) {
  const name = SHEETS.find(({ kind }) => kind === exportKind)?.name;
  const onTheTrip = `in Operations, under Sheets on the trip's page${name ? `, beside “${name}”` : ""}`;
  return exportKind === "passenger"
    ? `Try again makes the same sheet. Download it under Ticketing, with Export Passengers, or ${onTheTrip}.`
    : `Download it ${onTheTrip}. It is made afresh there. Try again clears this line and downloads nothing.`;
}
const NOT_TWICE = "Saved rows are not saved twice.";

/** Only who started it could go on with it, and they are gone. What helps instead, kind by kind. */
function leftAdvice(kind: RecoveryKind, subject: string | null) {
  switch (kind) {
    case "imports":
      return `The sheet was on their computer. Find the same file, then import it in Operations, under Sheets on the trip's page. ${NOT_TWICE} This line goes once every row is in.`;
    case "exports": {
      const name = SHEETS.find((sheet) => sheet.kind === exportKindOf(subject))?.name;
      return `If the sheet is still needed, make it yourself in Operations, under Sheets on the trip's page${name ? `, beside “${name}”` : ""}. This line goes once you have.`;
    }
    default:
      return "The Job Card is gone from every list, and nothing here can finish the rest. Tell whoever looks after the CRM which Job Card it was.";
  }
}

function stuckWords(kind: RecoveryKind, item: StuckWork) {
  const { count, refused = 0, state, subject, total } = item;
  const stopped = state === "stopped" ? "It stopped without finishing. " : "";
  switch (kind) {
    case "imports":
      return {
        advice: [IMPORT_AGAIN, refused > 0 ? PUT_RIGHT : "", NOT_TWICE].filter(Boolean).join(" "),
        linkLabel: "Open the Job Card",
        title: `Import for ${subject}`,
        words: `${stopped}${figure(count)} of ${counted(total ?? count, "row", "rows")} not saved yet.${refused > 0 ? ` ${counted(refused, "row was", "rows were")} tried and could not be saved.` : ""}`,
      };
    case "exports":
      return {
        advice: exportAdvice(item.retry?.kind === "export" ? item.retry.exportKind : ""),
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
            : "Press Try again to go on where it stopped. Nobody is reminded twice.",
        linkLabel: "Open Settings",
        title: "Daily reminders",
        words: `${stopped || "They failed. "}${counted(count, "record was", "records were")} checked before that.`,
      };
    default:
      return {
        advice:
          "Press Try again, and the next clean-up tries once more. If this line comes back, delete the file in Google Drive, then confirm it in Settings under Google Drive.",
        linkLabel: "Open Settings",
        title: "Temporary passport file in Google Drive",
        words: `Google Drive refused to delete it ${counted(count, "time", "times")}.`,
      };
  }
}

export function stuckRow(kind: RecoveryKind, item: StuckWork): RecoveryRow {
  const { href, id, retry, startedByDeleted, subject, updatedAt } = item;
  const row = { href, id, retry, running: false, updatedAt, ...stuckWords(kind, item) };
  return startedByDeleted
    ? {
        ...row,
        advice: leftAdvice(kind, subject),
        standing: "Started by a deleted colleague",
        words: `A colleague who was deleted from the team started this. ${row.words}`,
      }
    : row;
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
  nobody:
    "The people it was for can no longer open this record, so it is not sent again. There is nothing to do.",
  off: "Sending again is switched off. An Admin can switch it on in Settings.",
  sending: "It is on its way again.",
  too_old:
    "It is more than a week old, so it is not sent again. They have it in their notifications.",
  used: "It was already sent again once. Tell them yourself.",
} satisfies Record<Exclude<FailedEmail["retry"]["state"], "ready">, string>;

/** The same, for the person the email was for. */
const YOUR_FIRST_STEPS = {
  ...FIRST_STEPS,
  address_refused: "Check your address in the Team Directory first.",
  may_have_arrived: "Look in your inbox first.",
} satisfies Record<FailureReason, string>;
const YOUR_NO_RETRY = {
  ...NO_RETRY,
  address_changed: "Your address has changed since, so it is not sent again.",
  may_have_arrived: "It is not sent again, because it could arrive twice. Look in your inbox.",
  nobody: "You may not get it any more. There is nothing to do.",
  too_old:
    "It is more than a week old, so it is not sent again. You have it in your notifications.",
  used: "It was already sent again once, and is not sent a third time.",
} satisfies typeof NO_RETRY;

const people = (count: number) => counted(count, "person", "people");

const nameOf = (name: string | null) => name ?? "someone who was deleted from the team";

/** What to do, for this reader: they may send it again, only its person may, or nobody can. */
function emailAdvice({ failures, recipient, retry, sender }: FailedEmail) {
  const { count, state } = retry;
  const yours = recipient?.you === true;
  const waits = state === "ready" || state === "off";
  if (recipient && waits && sender === "nobody") {
    return `Nobody can send it again from here. Tell ${nameOf(recipient.name)} yourself.`;
  }
  const steps = yours ? YOUR_FIRST_STEPS : FIRST_STEPS;
  const first = failures.map(({ reason }) => steps[reason]).find(Boolean) ?? "";
  const only =
    recipient && waits && sender === "recipient"
      ? `${state === "off" || first ? "Then ask" : "Ask"} ${nameOf(recipient.name)} to send it again from their own Recovery page. Nobody else can.`
      : "";
  if (state !== "ready") {
    return `${(yours ? YOUR_NO_RETRY : NO_RETRY)[state]} ${only}`.trim();
  }
  const again = yours
    ? "Send again goes once, to you."
    : `Send again goes once, to ${people(count)} who may still get it.`;
  return `${first} ${only || again}`.trim();
}

/** Under the title, for an email to one other person. */
function emailStanding({ recipient, retry, sender }: FailedEmail) {
  if (!recipient || recipient.you) {
    return;
  }
  let who = "cannot be sent again";
  if (retry.state === "sending") {
    who = "on its way again";
  } else if (retry.state === "off" && sender !== "nobody") {
    who = "sending again is switched off";
  } else if (retry.state === "ready" && sender === "recipient") {
    who = "only they can send it again";
  } else if (retry.state === "ready" && sender === "you") {
    who = "can be sent again";
  }
  return `For ${nameOf(recipient.name)}: ${who}`;
}

function emailWords({ failures, recipient }: FailedEmail) {
  if (failures.length === 0) {
    return recipient && !recipient.you
      ? `Sending again to ${nameOf(recipient.name)}.`
      : "Sending again.";
  }
  if (recipient) {
    const whom = recipient.you ? "you" : nameOf(recipient.name);
    return `Not sent to ${whom}: ${failures.map(({ reason }) => REASON_WORDS[reason]).join("; ")}.`;
  }
  const reasons = failures.map(({ count, reason }) => `${people(count)}: ${REASON_WORDS[reason]}`);
  return `Not sent to ${reasons.join("; ")}.`;
}

export function emailRow(email: FailedEmail): RecoveryRow {
  const { count, state } = email.retry;
  return {
    advice: emailAdvice(email),
    href: email.href,
    id: email.eventId,
    linkLabel: "Open the record",
    retry:
      state === "ready" && email.sender === "you"
        ? { count, eventId: email.eventId, kind: "email" }
        : null,
    running: state === "sending",
    standing: emailStanding(email),
    title: email.title,
    updatedAt: email.updatedAt,
    words: emailWords(email),
  };
}
