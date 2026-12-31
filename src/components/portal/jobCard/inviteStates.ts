import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { formatDisplayDate } from "@/lib/formatDate";

export type InviteRow = FunctionReturnType<
  typeof api.customerTripInvites.listForJobCard
>["rows"][number];
export type TravellerId = InviteRow["travellerId"];
type EmailPreview = FunctionReturnType<typeof api.customerTripInviteEmails.preview>;
export type SkipReason = EmailPreview["skipped"][number]["reason"];
/** Why the server will not email someone, by traveller. */
export type Skips = ReadonlyMap<TravellerId, SkipReason>;
type Failure = NonNullable<NonNullable<InviteRow["delivery"]>["failure"]>;

/** Where a traveller stands with their invite. `open`: they hold no invite that works. */
export type InviteGroupId = "failed" | "invited" | "joined" | "open" | "sending" | "unsure";

/** A trip can have hundreds of travellers, and other groups follow each one. */
export const ROWS_SHOWN = 10;

/** What emailing someone in each group once more is called. */
export const SEND_WORDS = {
  failed: "Try again",
  invited: "Send again",
  joined: null,
  open: null,
  sending: null,
  unsure: "Try again",
} satisfies Record<InviteGroupId, string | null>;

export interface InviteTraveller {
  /** The server would email them now. */
  canEmail: boolean;
  /** Staff can make them a link to send themselves. */
  canLink: boolean;
  fullName: string;
  group: InviteGroupId;
  inviteId: string | null;
  row: InviteRow;
  travellerId: TravellerId;
  words: string;
}

const figure = (count: number) => count.toLocaleString("en-IN");
export const travellers = (count: number) =>
  `${figure(count)} ${count === 1 ? "traveller" : "travellers"}`;

const SKIP_WORDS = {
  access_taken_away: "Access was taken away. Give it back first",
  age_not_recorded: "Age not recorded: mark them adult to invite",
  already_in_app: "Already uses the app",
  cancelled: "Cancelled",
  email_not_valid: "Email address looks wrong",
  minor: "Under 18, seen by their guardian",
  no_email: "No email address",
} satisfies Record<SkipReason, string>;

const FAILURE_WORDS = {
  may_have_arrived: "May have arrived: the email service did not answer",
  no_longer_valid: "Not sent: the invite, trip or address changed first",
  not_accepted: "The email service did not accept it. Check the address",
  not_set_up: "Not sent: email is not set up",
  paused: "Not sent: invite emails were switched off",
  waited_too_long: "Not sent: it waited more than a day. Send it again",
} satisfies Record<Failure, string>;

function groupOf({ appAccess, delivery, inviteBlockedReason }: InviteRow, skip?: SkipReason) {
  if (appAccess === "joined") {
    return "joined";
  }
  if (appAccess !== "invited" || inviteBlockedReason || skip === "cancelled") {
    return "open";
  }
  if (delivery?.failure === "may_have_arrived") {
    return "unsure";
  }
  if (delivery?.status === "failed") {
    return "failed";
  }
  return delivery?.status === "sending" ? "sending" : "invited";
}

function endedWords(invite: InviteRow["invite"]) {
  switch (invite?.status) {
    case "claimed":
      return "App access was ended";
    case "expired":
      return `Link ran out on ${formatDisplayDate(invite.expiresAt)}`;
    // Staff ended it, or their email address was changed.
    case "revoked":
      return "Their last invite ended";
    default:
      return "Not invited yet";
  }
}

function openWords({ delivery, invite, inviteBlockedReason }: InviteRow, skip?: SkipReason) {
  const reason = skip ?? inviteBlockedReason;
  const words = reason ? SKIP_WORDS[reason] : endedWords(invite);
  return delivery?.failure === "may_have_arrived"
    ? `${words}. An earlier email may have arrived`
    : words;
}

function wordsOf(row: InviteRow, group: InviteGroupId, skip?: SkipReason) {
  const { delivery, invite } = row;
  if (group === "open") {
    return openWords(row, skip);
  }
  if (group === "joined") {
    return invite?.claimedAt
      ? `Opened the app on ${formatDisplayDate(invite.claimedAt)}`
      : "Uses the app";
  }
  if (delivery?.failure) {
    return FAILURE_WORDS[delivery.failure];
  }
  if (group === "sending") {
    return "Sending";
  }
  const made = formatDisplayDate(invite?.createdAt ?? null);
  return `${invite?.channel === "email" ? "Email sent" : "Link made"} on ${made}, not opened yet`;
}

/** Everyone on the list with where they stand. `skips` is null while nobody can be emailed. */
export function inviteTravellers(rows: readonly InviteRow[], skips: Skips | null) {
  return rows.map((row): InviteTraveller => {
    const skip = skips?.get(row.travellerId);
    const group = groupOf(row, skip);
    return {
      canEmail: skips !== null && skip === undefined,
      canLink: group !== "joined" && row.inviteBlockedReason === null && skip !== "cancelled",
      fullName: row.fullName,
      group,
      inviteId: row.invite?.id ?? null,
      row,
      travellerId: row.travellerId,
      words: wordsOf(row, group, skip),
    };
  });
}

export interface InviteGroup {
  attention: boolean;
  id: InviteGroupId;
  line: string;
  people: InviteTraveller[];
  title: string;
}

const GROUPS: readonly Pick<InviteGroup, "attention" | "id" | "title">[] = [
  { attention: false, id: "joined", title: "Use the app" },
  { attention: false, id: "sending", title: "Sending" },
  { attention: false, id: "invited", title: "Invited, not opened yet" },
  { attention: true, id: "unsure", title: "May have arrived" },
  { attention: true, id: "failed", title: "Could not send" },
  { attention: false, id: "open", title: "Not invited" },
];

const COUNTED: readonly [SkipReason, string][] = [
  ["access_taken_away", "with access taken away"],
  ["no_email", "without an email address"],
  ["email_not_valid", "with a wrong email address"],
  ["minor", "under 18"],
  ["age_not_recorded", "without a recorded age"],
  ["cancelled", "cancelled"],
];

/** "3 ready, 5 without an email address, 4 under 18" */
function openLine(people: readonly InviteTraveller[], skips: Skips | null) {
  const reasons = people.map(
    ({ row, travellerId }) => skips?.get(travellerId) ?? row.inviteBlockedReason
  );
  const count = (wanted: SkipReason | null) => reasons.filter((one) => one === wanted).length;
  const parts = [[null, "ready"] as const, ...COUNTED].flatMap(([reason, words]) =>
    count(reason) > 0 ? [`${figure(count(reason))} ${words}`] : []
  );
  return parts.join(", ");
}

function lastInvited(people: readonly InviteTraveller[]) {
  const invites = people.flatMap(({ row }) => row.invite ?? []);
  const last = invites.reduce((newest, one) => (one.createdAt > newest.createdAt ? one : newest));
  return `${last.channel === "email" ? "Last sent" : "Last link made"} ${formatDisplayDate(last.createdAt)}`;
}

function lineOf(id: InviteGroupId, people: readonly InviteTraveller[], skips: Skips | null) {
  switch (id) {
    case "failed": {
      const reasons = new Set(people.map(({ words }) => words));
      return reasons.size === 1 ? [...reasons].join("") : "Open the list for each reason";
    }
    case "invited":
      return lastInvited(people);
    case "joined":
      return "";
    case "open":
      return openLine(people, skips);
    case "sending":
      return "This changes by itself when each email is out";
    case "unsure":
      return "The email service did not answer. Ask them before you send again";
    default:
      return id satisfies never;
  }
}

/** The groups that have someone in them, in the order staff act on them. */
export function inviteGroups(people: readonly InviteTraveller[], skips: Skips | null) {
  return GROUPS.flatMap((group): InviteGroup[] => {
    const own = people.filter((one) => one.group === group.id);
    return own.length > 0 ? [{ ...group, line: lineOf(group.id, own, skips), people: own }] : [];
  });
}

export const skipWords = (reason: SkipReason) => SKIP_WORDS[reason];
