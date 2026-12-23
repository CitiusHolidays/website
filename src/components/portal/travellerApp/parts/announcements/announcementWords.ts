import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { formatDisplayDateTime } from "@/lib/formatDate";
import { mapMutationError } from "@/lib/portal/runMutation";

export type Reach = FunctionReturnType<typeof api.crm.officeAnnouncements.preview>;
export type SentRow = FunctionReturnType<
  typeof api.crm.fieldSync.listAnnouncements
>["page"][number];

export interface Group {
  code: string;
  id: string;
}

/** As the server has it (convex/crm/fieldSync.ts, MAX_ANNOUNCEMENT_LENGTH). */
export const MESSAGE_LIMIT = 4000;
export const WHOLE_TRIP = "Whole trip";
const ONE_SENTENCE_END = /[.!?]$/;

export const inThousands = (count: number) => count.toLocaleString("en-GB");
export const people = (count: number) =>
  `${inThousands(count)} ${count === 1 ? "person" : "people"}`;

/** What the message still needs before anyone is asked to send it. */
export function messageProblem(text: string) {
  const { length } = text.trim();
  if (length === 0) {
    return "Write the message.";
  }
  return length > MESSAGE_LIMIT
    ? `This is ${inThousands(length - MESSAGE_LIMIT)} characters too long.`
    : "";
}

/** Under the number of people, before the question is asked. */
export function reachLine({ recipientCount: all, withAppCount: withApp }: Reach) {
  if (all === 0) {
    return "Nobody is travelling here yet, so there is nobody to send it to.";
  }
  if (withApp === 0) {
    return `${all === 1 ? "They do not have" : "None of them has"} the app yet.`;
  }
  if (withApp === all) {
    return `${all === 1 ? "They have" : "All of them have"} the app and see it there.`;
  }
  const without = all - withApp;
  return `${inThousands(withApp)} ${withApp === 1 ? "has" : "have"} the app and ${withApp === 1 ? "sees" : "see"} it there. ${inThousands(without)} ${without === 1 ? "does" : "do"} not.`;
}

/** The question's own sentence: who it goes to and how many of them can read it now. */
export function goesTo({ recipientCount: all, withAppCount: withApp }: Reach) {
  const start = `This goes to ${people(all)};`;
  if (all === 1) {
    return `${start} they ${withApp === 1 ? "have" : "do not have"} the app.`;
  }
  if (withApp === 0 || withApp === all) {
    return `${start} ${withApp === 0 ? "none of them has" : "all of them have"} the app.`;
  }
  return `${start} ${inThousands(withApp)} ${withApp === 1 ? "has" : "have"} the app.`;
}

/** Someone who joins the app later finds it under Updates, so "never" would be wrong. */
export function whoMissesIt({ recipientCount: all, withAppCount: withApp }: Reach) {
  const without = all - withApp;
  if (without === 0) {
    return null;
  }
  const who = withApp === 0 ? "They" : `The other ${without === 1 ? "one" : inThousands(without)}`;
  const verb = without === 1 && withApp > 0 ? "sees" : "see";
  return `${who} ${verb} it only after joining the app. Call or email them if it cannot wait.`;
}

const listed = (parts: readonly string[]) =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** "Whole trip: 92 in SRI-A and 86 in SRI-B". The numbers are left out unless they add up. */
export function audienceLine(
  group: Group | null,
  total: number,
  byGroup: readonly { code: string; count: number }[] | null
) {
  if (group) {
    return `Only ${group.code}`;
  }
  const inGroups = byGroup?.reduce((sum, { count }) => sum + count, 0) ?? 0;
  if (!byGroup || inGroups === 0 || inGroups > total) {
    return WHOLE_TRIP;
  }
  const parts = byGroup.filter(({ count }) => count > 0);
  const loose = total - inGroups;
  return `${WHOLE_TRIP}: ${listed([
    ...parts.map(({ code, count }) => `${inThousands(count)} in ${code}`),
    ...(loose > 0 ? [`${inThousands(loose)} in no group`] : []),
  ])}`;
}

export const sentLine = ({ authorName, sharedAt }: Pick<SentRow, "authorName" | "sharedAt">) =>
  `${formatDisplayDateTime(sharedAt)}, by ${authorName}`;

export function sentTo(row: SentRow, groups: readonly Group[]) {
  const { batchLabel, recipientCount, travelBatchId } = row;
  const name = travelBatchId
    ? groups.find(({ id }) => id === travelBatchId)?.code || batchLabel || "One group"
    : WHOLE_TRIP;
  return `${name}, ${inThousands(recipientCount)}`;
}

const TIME = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit" });
const DAY_AND_TIME = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  month: "short",
});

/** The time under a message, by the customer app's own rule (citius-app, i18n/format.ts formatMoment). */
export function appMoment(at: number, today: string) {
  const date = new Date(at);
  const day = date.toLocaleDateString("en-CA");
  return (day === today ? TIME : DAY_AND_TIME).format(date);
}

/** Why the number of people cannot be read, or why sending was refused. */
export type Refusal = "appOff" | "other";

export const refusalOf = (cause: unknown): Refusal =>
  cause instanceof ConvexError && cause.data === "APP_PILOT_OFF" ? "appOff" : "other";

/** What the server said when it refused, as a sentence after "Nothing was sent." */
export function refusedWords(cause: unknown) {
  if (!(cause instanceof ConvexError)) {
    return "Something went wrong on the way. Send it again: it goes out once.";
  }
  if (refusalOf(cause) === "appOff") {
    return "Travellers no longer see this trip in their app.";
  }
  if (cause.data === "FORBIDDEN") {
    return "You can no longer send announcements for this trip.";
  }
  const words = mapMutationError(cause, "Try again.");
  return ONE_SENTENCE_END.test(words) ? words : `${words}.`;
}
