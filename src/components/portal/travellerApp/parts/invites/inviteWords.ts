import { ConvexError } from "convex/values";
import {
  type InviteTraveller,
  type SkipReason,
  type Skips,
  skipWords,
  type TravellerId,
  travellers,
} from "@/components/portal/jobCard/inviteStates";
import { mapMutationError } from "@/lib/portal/runMutation";

/** As many as the server emails at one press (convex/lib/customerTripInvites.ts). */
export const MOST_AT_ONCE = 200;
const ONE_SENTENCE_END = /[.!?]$/;
const DAY_MS = 86_400_000;
const LINK_DAYS = 30;

/** What the question asks: who gets the email, who does not and why. It stays as it was read. */
export interface Asked {
  /** More who could get it, but not at the same press. */
  later: number;
  leftOut: { names: string[]; reason: SkipReason }[];
  /** Whose phone number has no country code. */
  phoneNotes: string[];
  recipients: InviteTraveller[];
  /** Someone's earlier link stops working. */
  replaces: boolean;
  /** Everyone named to the server, which leaves out the same people for the same reasons. */
  travellerIds: TravellerId[];
}

/** The question about these travellers, as the server would answer it now. */
export function askAbout(
  people: readonly InviteTraveller[],
  skips: Skips,
  noCountryCode: ReadonlySet<TravellerId>
): Asked {
  const ready = people.filter(({ travellerId }) => !skips.has(travellerId));
  const recipients = ready.slice(0, MOST_AT_ONCE);
  const byReason = new Map<SkipReason, string[]>();
  const left: TravellerId[] = [];
  for (const { fullName, travellerId } of people) {
    const reason = skips.get(travellerId);
    if (reason) {
      byReason.set(reason, [...(byReason.get(reason) ?? []), fullName]);
      left.push(travellerId);
    }
  }
  return {
    later: ready.length - recipients.length,
    leftOut: [...byReason].map(([reason, names]) => ({ names, reason })),
    phoneNotes: recipients.flatMap(({ fullName, travellerId }) =>
      noCountryCode.has(travellerId) ? [fullName] : []
    ),
    recipients,
    replaces: recipients.some(({ row }) => row.appAccess === "invited"),
    travellerIds: [...recipients.map(({ travellerId }) => travellerId), ...left],
  };
}

/** Changes when other people would get it, or one of them was invited since. */
export const askedKey = ({ recipients }: Asked) =>
  recipients.map(({ inviteId, travellerId }) => `${travellerId} ${inviteId}`).join("\n");

const FEW_NAMES = 6;

/** "Asha Rao, Ravi Iyer and 4 others" */
export function named(names: readonly string[]) {
  const shown = names.length > FEW_NAMES ? names.slice(0, FEW_NAMES - 1) : names;
  const more = names.length - shown.length;
  const parts = more > 0 ? [...shown, `${more} others`] : shown;
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

export const leftOutLine = ({ names, reason }: Asked["leftOut"][number]) => ({
  names: named(names),
  reason: skipWords(reason),
});

export const emailButton = (count: number) =>
  count > 0 ? `Email ${travellers(count)}` : "Email travellers";

const codeOf = (cause: unknown) => (cause instanceof ConvexError ? cause.data : null);
export const isAppOff = (cause: unknown) => codeOf(cause) === "APP_PILOT_OFF";
export const isForbidden = (cause: unknown) => codeOf(cause) === "FORBIDDEN";

/** What the server said when it refused, as a sentence after "Nothing was sent." */
export function refusedWords(cause: unknown) {
  if (!(cause instanceof ConvexError)) {
    return "Something went wrong on the way. Press again: each traveller gets one email.";
  }
  if (isAppOff(cause)) {
    return "Travellers no longer see this trip in their app.";
  }
  if (isForbidden(cause)) {
    return "You can no longer invite travellers on this trip.";
  }
  const words = mapMutationError(cause, "Try again.");
  return ONE_SENTENCE_END.test(words) ? words : `${words}.`;
}

/** The server's own form of a day in this email (convex/lib/bookingEmailContent.ts). */
const EMAIL_DAY = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});
const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;
const emailDay = (day: string) => {
  const [iso] = ISO_DAY.exec(day) ?? [];
  return iso ? EMAIL_DAY.format(new Date(`${iso}T00:00:00Z`)) : "";
};
const WHITESPACE = /\s+/;

/** The words of the invite email (convex/lib/tripInviteEmail.ts) for one traveller, sent today. */
export function inviteLetter(
  trip: { destination: string; end: string; start: string },
  fullName: string,
  today: string
) {
  const [start, end] = [emailDay(trip.start), emailDay(trip.end)];
  const destination = trip.destination.trim();
  const name = destination ? `${destination} trip` : "trip with Citius Holidays";
  const until = emailDay(new Date(Date.parse(today) + LINK_DAYS * DAY_MS).toISOString());
  const dates = start && end && start !== end ? `${start} – ${end}` : start || end;
  return {
    body: `You can now see your ${name} in the Citius Holidays app. Open this email on your phone and tap the button.`,
    button: "Open your trip",
    closing: `This link is only for you and works once, until ${until}. Please do not forward this email.`,
    details: [
      { label: "Trip", value: destination },
      { label: "Travel dates", value: dates },
    ].filter(({ value }) => value),
    greeting: `Hi ${fullName.trim().split(WHITESPACE)[0]},`,
    sender: "Citius Holidays",
    subject: `Your ${name} is in the app`,
  };
}

export type InviteLetter = ReturnType<typeof inviteLetter>;
