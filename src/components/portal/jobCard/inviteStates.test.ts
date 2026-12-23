import { expect, test } from "bun:test";
import {
  type InviteRow,
  inviteGroups,
  inviteTravellers,
  type SkipReason,
  type TravellerId,
} from "./inviteStates";

const DAY = Date.UTC(2026, 11, 15, 6);
type Invite = NonNullable<InviteRow["invite"]>;
type Delivery = NonNullable<InviteRow["delivery"]>;
const invite = (over: Partial<Invite> = {}): Invite => {
  // SAFETY: as for a traveller, an id is a string here.
  const id = "invite" as Invite["id"];
  return {
    channel: "email",
    claimedAt: null,
    createdAt: DAY,
    createdByName: "Farhan",
    expiresAt: DAY + 1,
    id,
    status: "pending",
    ...over,
  };
};
const EMAIL = { channel: "email", updatedAt: DAY } as const;
const SENDING: Delivery = { ...EMAIL, failure: null, status: "sending" };
const SENT: Delivery = { ...EMAIL, failure: null, status: "sent" };
const failed = (failure: NonNullable<Delivery["failure"]>): Delivery => ({
  ...EMAIL,
  failure,
  status: "failed",
});
const idOf = (id: string) => {
  // SAFETY: an id is a string to everything these tests reach.
  const own = id as TravellerId;
  return own;
};
const rowsOf = (cases: readonly Partial<InviteRow>[]) =>
  cases.map(
    (over, index): InviteRow => ({
      appAccess: "none",
      delivery: null,
      fullName: `Traveller ${index}`,
      invite: null,
      inviteBlockedReason: null,
      isMinor: false,
      travellerId: idOf(`t${index}`),
      ...over,
    })
  );
const skipsOf = (entries: readonly [string, SkipReason][]) =>
  new Map(entries.map(([id, reason]) => [idOf(id), reason]));
const NONE = skipsOf([]);

test.each([
  [
    "the app wins over a failed email",
    { appAccess: "joined", delivery: failed("not_accepted"), invite: invite({ claimedAt: DAY }) },
    "joined",
    "Opened the app on 15/12/2026",
  ],
  [
    "an answer that never came is not called a failure",
    { appAccess: "invited", delivery: failed("may_have_arrived"), invite: invite() },
    "unsure",
    "May have arrived: the email service did not answer",
  ],
  [
    "a refused address",
    { appAccess: "invited", delivery: failed("not_accepted"), invite: invite() },
    "failed",
    "The email service did not accept it. Check the address",
  ],
  [
    "on its way",
    { appAccess: "invited", delivery: SENDING, invite: invite() },
    "sending",
    "Sending",
  ],
  [
    "sent",
    { appAccess: "invited", delivery: SENT, invite: invite() },
    "invited",
    "Email sent on 15/12/2026, not opened yet",
  ],
  [
    "a copied link is not called an email",
    { appAccess: "invited", invite: invite({ channel: "link" }) },
    "invited",
    "Link made on 15/12/2026, not opened yet",
  ],
  [
    "a link that ran out can be invited again",
    { delivery: failed("not_accepted"), invite: invite({ status: "expired" }) },
    "open",
    "Link ran out on 15/12/2026",
  ],
  [
    "an invite that ended when the email address changed",
    { delivery: SENT, invite: invite({ status: "revoked" }) },
    "open",
    "Their last invite ended",
  ],
  [
    "an email that may have arrived, whatever ended the invite after it",
    { delivery: failed("may_have_arrived"), invite: invite({ status: "revoked" }) },
    "open",
    "Their last invite ended. An earlier email may have arrived",
  ],
  [
    "a minor invited before their age was known",
    { appAccess: "invited", invite: invite(), inviteBlockedReason: "minor" },
    "open",
    "Under 18, seen by their guardian",
  ],
] as const)("%s", (_name, row, group, words) => {
  const [one] = inviteTravellers(rowsOf([row]), NONE);
  expect([one?.group, one?.words]).toEqual([group, words]);
});

test("the group that was not invited says how many are ready and what the others lack", () => {
  const rows = rowsOf([{}, {}, {}, {}, { inviteBlockedReason: "minor", isMinor: true }]);
  const skips = skipsOf([
    ["t2", "no_email"],
    ["t3", "cancelled"],
    ["t4", "minor"],
  ]);
  const people = inviteTravellers(rows, skips);
  expect(inviteGroups(people, skips).map(({ line }) => line)).toEqual([
    "2 ready, 1 without an email address, 1 under 18, 1 cancelled",
  ]);
  expect(people.map(({ canEmail }) => canEmail)).toEqual([true, true, false, false, false]);
  // Without an email a link still reaches them; a minor or someone who cancelled gets none.
  expect(people.map(({ canLink }) => canLink)).toEqual([true, true, true, false, false]);
});

test("while nobody can be emailed, nobody is offered an email", () => {
  const people = inviteTravellers(rowsOf([{}]), null);
  expect(people.map(({ canEmail, canLink }) => [canEmail, canLink])).toEqual([[false, true]]);
});
