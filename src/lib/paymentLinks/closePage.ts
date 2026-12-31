import { cancelLink, type LinkLookup, lookUpLink, readCashfreeLink } from "./cashfreeLink";
import { type KnownLink, type LinkSession, recordFound, save } from "./linkAtCashfree";

/** Ending a payment page at Cashfree, for a customer's request and for a change staff made. */

export const wasPaid = (lookup: LinkLookup) =>
  lookup.kind === "found" &&
  (lookup.link.paidMinor > 0 || ["PAID", "PARTIALLY_PAID"].includes(lookup.link.status));

/** Closes a page that must not be paid any more, and says what became of it. */
export async function closePage(
  session: LinkSession,
  link: KnownLink,
  /** Staff's own change closed it, so the activity log names them. */
  { byStaff = false } = {}
): Promise<"closed" | "paid" | "unknown"> {
  const reply = await cancelLink(session.call, link.linkId)
    .then((answered) => readCashfreeLink(answered, link))
    .catch(() => null);
  const lookup: LinkLookup = reply
    ? { kind: "found", link: reply }
    : await lookUpLink(session.call, link);
  if (wasPaid(lookup)) {
    // The payment got there first.
    return "paid";
  }
  if (lookup.kind !== "found" || lookup.link.status === "ACTIVE") {
    return "unknown";
  }
  await save("cancel", link, () => recordFound(session, link, lookup.link, { byStaff }));
  return "closed";
}
