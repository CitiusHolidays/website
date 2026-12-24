import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { PARENTAL_CONSENT_TEXT_VERSIONS, TRIP_INVITE_ERRORS } from "./customerTripInvites";

/**
 * A guardian's consent for one child on one trip (ADR 0018, ADR 0020).
 *
 * Every choice that counts, and every choice the app gives up on, moves the child's `consentTurn`
 * on by one. A choice from the app names the turn its phone was showing and counts only while that
 * is still the turn, so it can only override what the guardian had already seen. Neither a late
 * call nor a wrong clock can break that.
 */

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const TEXT_VERSION_LIMIT = 64;

type ConsentAction = Doc<"customerParentalConsents">["action"];
type Entitlement = Doc<"customerJourneyEntitlements">;

export const consentValidator = v.union(
  v.literal("granted"),
  v.literal("withdrawn"),
  v.literal("none")
);

export const consentChoiceValidator = v.object({
  /** A random id the app makes for each tap. */
  requestId: v.string(),
  /** The `consentTurn` the phone was showing when the guardian tapped. */
  seenTurn: v.number(),
});
type ConsentChoice = Infer<typeof consentChoiceValidator>;

export const consentAnswerValidator = v.object({
  consent: consentValidator,
  consentTurn: v.number(),
  /** Final: whether this choice counted, whatever was chosen since. */
  outcome: v.union(v.literal("counted"), v.literal("not_counted")),
});
type ConsentAnswer = Infer<typeof consentAnswerValidator>;

/** One guardian's own consent for one child, and the turn it stands at. */
export async function consentState(
  ctx: QueryCtx | MutationCtx,
  entitlementId: Id<"customerJourneyEntitlements">,
  minorId: Id<"travellers">
) {
  const [entitlement, latest] = await Promise.all([
    ctx.db.get("customerJourneyEntitlements", entitlementId),
    ctx.db
      .query("customerParentalConsents")
      .withIndex("by_entitlementId_and_minorTravellerId_and_turn", (q) =>
        q.eq("entitlementId", entitlementId).eq("minorTravellerId", minorId)
      )
      .order("desc")
      .first(),
  ]);
  return {
    consent: latest?.action ?? ("none" as const),
    consentTurn: entitlement?.consentTurns?.[minorId] ?? 0,
  };
}

async function moveTurn(
  ctx: MutationCtx,
  entitlementId: Id<"customerJourneyEntitlements">,
  minorId: Id<"travellers">
) {
  const entitlement = await ctx.db.get("customerJourneyEntitlements", entitlementId);
  const turns = entitlement?.consentTurns ?? {};
  const turn = (turns[minorId] ?? 0) + 1;
  await ctx.db.patch("customerJourneyEntitlements", entitlementId, {
    consentTurns: { ...turns, [minorId]: turn },
  });
  return turn;
}

/**
 * Takes deleted children off the guardians' grants on their trip. It goes by the trip, not by the
 * consent rows: a choice that was only closed moved the turn and left no row.
 */
export async function forgetConsentTurns(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  childIds: readonly Id<"travellers">[]
) {
  const entitlements = await ctx.db
    .query("customerJourneyEntitlements")
    .withIndex("by_jobCardId_and_revokedAt", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  await Promise.all(
    entitlements.map(async ({ _id, consentTurns }) => {
      if (!(consentTurns && childIds.some((childId) => consentTurns[childId] !== undefined))) {
        return;
      }
      const kept = { ...consentTurns };
      for (const childId of childIds) {
        delete kept[childId];
      }
      await ctx.db.patch("customerJourneyEntitlements", _id, { consentTurns: kept });
    })
  );
}

export function requireConsentVersion(version: string) {
  if (!PARENTAL_CONSENT_TEXT_VERSIONS.some((known) => known === version)) {
    throw new ConvexError(TRIP_INVITE_ERRORS.consentVersion);
  }
}

/** What the app sent, cut by whole characters so that an emoji is never split. */
function keptTextVersion(version: string) {
  return Array.from(version.slice(0, TEXT_VERSION_LIMIT * 2))
    .slice(0, TEXT_VERSION_LIMIT)
    .join("");
}

interface ConsentInput {
  action: ConsentAction;
  authUserId: string;
  entitlement: Entitlement;
  guardian: Doc<"travellers">;
  minor: Doc<"travellers">;
  textVersion: string;
}

async function recordConsent(ctx: MutationCtx, input: ConsentInput, requestId?: string) {
  await ctx.db.insert("customerParentalConsents", {
    action: input.action,
    authUserId: input.authUserId,
    consentTextVersion: keptTextVersion(input.textVersion),
    entitlementId: input.entitlement._id,
    guardianTravellerId: input.guardian._id,
    jobCardId: input.guardian.jobCardId,
    minorTravellerId: input.minor._id,
    recordedAt: Date.now(),
    requestId,
    source: "guardian_invite",
    turn: await moveTurn(ctx, input.entitlement._id, input.minor._id),
  });
}

/** The row a choice left when it counted. An id that counted for something else is an error. */
async function countedChoice(
  ctx: MutationCtx,
  entitlementId: Id<"customerJourneyEntitlements">,
  requestId: string,
  expected: { action?: ConsentAction; minorId: Id<"travellers"> }
) {
  const row = await ctx.db
    .query("customerParentalConsents")
    .withIndex("by_entitlementId_and_requestId", (q) =>
      q.eq("entitlementId", entitlementId).eq("requestId", requestId)
    )
    .first();
  if (
    row &&
    (row.minorTravellerId !== expected.minorId ||
      (expected.action !== undefined && row.action !== expected.action))
  ) {
    throw new ConvexError(TRIP_INVITE_ERRORS.consentReused);
  }
  return row;
}

function requireChoice(choice: ConsentChoice, currentTurn: number) {
  const known =
    Number.isInteger(choice.seenTurn) && choice.seenTurn >= 0 && choice.seenTurn <= currentTurn;
  if (!(known && REQUEST_ID_PATTERN.test(choice.requestId))) {
    throw new ConvexError(TRIP_INVITE_ERRORS.consentChoice);
  }
}

/**
 * Counts a guardian's choice, or answers that it did not count. A choice that changes nothing is
 * still recorded: the guardian made it, it must not lose to an older one still on its way, and its
 * retry finds the row. Withdrawing never depends on the text version.
 */
export async function chooseConsent(
  ctx: MutationCtx,
  input: ConsentInput,
  choice: ConsentChoice
): Promise<ConsentAnswer> {
  const { action, entitlement, minor } = input;
  const before = await consentState(ctx, entitlement._id, minor._id);
  requireChoice(choice, before.consentTurn);
  const target = { action, minorId: minor._id };
  if (await countedChoice(ctx, entitlement._id, choice.requestId, target)) {
    return { ...before, outcome: "counted" };
  }
  if (action === "granted") {
    requireConsentVersion(input.textVersion);
  }
  if (choice.seenTurn !== before.consentTurn) {
    return { ...before, outcome: "not_counted" };
  }
  await recordConsent(ctx, input, choice.requestId);
  return { ...(await consentState(ctx, entitlement._id, minor._id)), outcome: "counted" };
}

/**
 * A choice from an app that names no turn: it counts when it arrives. One that changes nothing
 * leaves no row, but it is still the newest choice, so an older one on its way loses to it.
 */
export async function chooseConsentOnArrival(ctx: MutationCtx, input: ConsentInput) {
  if (input.action === "granted") {
    requireConsentVersion(input.textVersion);
  }
  const { consent } = await consentState(ctx, input.entitlement._id, input.minor._id);
  if (consent === input.action) {
    await moveTurn(ctx, input.entitlement._id, input.minor._id);
  } else {
    await recordConsent(ctx, input);
  }
}

/**
 * The tick on an invite, whose call can arrive late. It never turns consent back on after the
 * guardian withdrew it on this trip; they give it again on the consent screen.
 */
export async function tickConsentOnInvite(ctx: MutationCtx, input: Omit<ConsentInput, "action">) {
  const { consent } = await consentState(ctx, input.entitlement._id, input.minor._id);
  if (consent !== "withdrawn") {
    await recordConsent(ctx, { ...input, action: "granted" });
  }
}

/**
 * Settles a choice that got no answer: it had counted, or from now on it never can. Moving the turn
 * is what refuses it later, so nothing is stored for an id the server never saw.
 */
export async function closeConsentChoice(
  ctx: MutationCtx,
  input: { choice: ConsentChoice; entitlement: Entitlement; minorId: Id<"travellers"> }
): Promise<ConsentAnswer> {
  const { choice, entitlement, minorId } = input;
  const [before, minor] = await Promise.all([
    consentState(ctx, entitlement._id, minorId),
    ctx.db.get("travellers", minorId),
  ]);
  const onThisTrip = minor !== null && minor.jobCardId === entitlement.jobCardId;
  if (!(onThisTrip || entitlement.consentTurns?.[minorId])) {
    throw new ConvexError(TRIP_INVITE_ERRORS.consentNotGuardian);
  }
  requireChoice(choice, before.consentTurn);
  if (await countedChoice(ctx, entitlement._id, choice.requestId, { minorId })) {
    return { ...before, outcome: "counted" };
  }
  if (choice.seenTurn < before.consentTurn) {
    return { ...before, outcome: "not_counted" };
  }
  const consentTurn = await moveTurn(ctx, entitlement._id, minorId);
  return { consent: before.consent, consentTurn, outcome: "not_counted" };
}
