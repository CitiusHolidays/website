import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { actor, addTraveller, harness, NOW, seed } from "./crm/appTrip.fixture";
import { accountDeletionSubjectHash } from "./lib/accountDeletionReceipts";
import {
  hashTripInviteToken,
  PARENTAL_CONSENT_TEXT_VERSIONS,
  TRIP_INVITE_ERRORS,
} from "./lib/customerTripInvites";

/**
 * A guardian's consent for a child (ADR 0018, ADR 0020): withdrawing always works, and a choice
 * counts only if nothing changed since the guardian looked, however late or often it arrives.
 */

type Harness = ReturnType<typeof harness>;
type Trip = Awaited<ReturnType<typeof seed>>;
type Action = "granted" | "withdrawn";
interface Choice {
  requestId: string;
  seenTurn: number;
}

const [CURRENT_TEXT] = PARENTAL_CONSENT_TEXT_VERSIONS;

async function childOf(t: Harness, trip: Trip, extra: Parameters<typeof addTraveller>[2]) {
  return await addTraveller(t, trip.jobCardId, {
    firstGuardianTravellerId: trip.travellerOf.asha,
    isMinor: true,
    ...extra,
  });
}

async function family() {
  const t = harness();
  const trip = await seed(t);
  const child = await childOf(t, trip, { fullName: "Kiran Testguest" });
  return { child, t, trip };
}

/** One guardian's calls about one child, as the app makes them. */
function guardian(t: Harness, trip: Trip, child: Id<"travellers">, key: "asha" | "ravi" = "asha") {
  const me = actor(t, key);
  const tripId = trip.tripOf[key];
  return {
    close: (choice: Choice) =>
      me.mutation(api.customerApp.closeParentalConsentChoice, {
        minorTravellerId: child,
        requestId: choice.requestId,
        seenTurn: choice.seenTurn,
        tripId,
      }),
    read: async () => {
      const detail = await me.query(api.customerApp.getMyTrip, { referenceNow: NOW, tripId });
      const row = detail?.minors.find((minor) => minor.travellerId === child);
      return { consent: row?.consent, turn: row?.consentTurn ?? 0 };
    },
    send: (action: Action, choice?: Choice, textVersion: string = CURRENT_TEXT) =>
      me.mutation(api.customerApp.setParentalConsent, {
        action,
        ...(choice && { choice: { requestId: choice.requestId, seenTurn: choice.seenTurn } }),
        minorTravellerId: child,
        textVersion,
        tripId,
      }),
  };
}

const counted = (consent: Action, consentTurn: number) => ({
  consent,
  consentTurn,
  outcome: "counted" as const,
});
const notCounted = (consent: Action | "none", consentTurn: number) => ({
  consent,
  consentTurn,
  outcome: "not_counted" as const,
});

let invites = 0;
/** A new invite for Asha, who may already have the trip; returns her claim with the consent tick. */
async function claimWithTick(t: Harness, trip: Trip, child: Id<"travellers">) {
  invites += 1;
  const token = `invite${String(invites).padStart(37, "0")}`;
  await actor(t, "ops-head").mutation(api.customerTripInvites.createInvites, {
    channel: "link",
    invites: [{ tokenHash: await hashTripInviteToken(token), travellerId: trip.travellerOf.asha }],
    jobCardId: trip.jobCardId,
  });
  return () =>
    actor(t, "asha").mutation(api.customerApp.claimInvite, {
      consent: { minorTravellerIds: [child], textVersion: CURRENT_TEXT },
      token,
    });
}

function rowsOf(t: Harness, child: Id<"travellers">) {
  return t.run((ctx) =>
    ctx.db
      .query("customerParentalConsents")
      .withIndex("by_minorTravellerId_and_recordedAt", (q) => q.eq("minorTravellerId", child))
      .collect()
  );
}

let requests = 0;
function requestId() {
  requests += 1;
  return `request-${String(requests).padStart(12, "0")}`;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("withdrawing consent", () => {
  test("works with a retired, unknown, empty or very long text version, and keeps what was sent", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    const sent = ["2020-01-01", "never-published", "", "x".repeat(5000), "🙂".repeat(200)];
    for (const version of sent) {
      await asha.send("granted");
      expect(await asha.send("withdrawn", undefined, version)).toBeNull();
      expect((await asha.read()).consent).toBe("withdrawn");
    }
    const kept = (await rowsOf(t, child))
      .filter((row) => row.action === "withdrawn")
      .map((row) => row.consentTextVersion);
    expect(kept).toEqual(["2020-01-01", "never-published", "", "x".repeat(64), "🙂".repeat(64)]);
  });

  test("works with any text version when the app names its choice too", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    await asha.send("granted");
    const choice = { requestId: requestId(), seenTurn: 1 };
    expect(await asha.send("withdrawn", choice, "never-published")).toEqual(
      counted("withdrawn", 2)
    );
  });

  test("giving consent still needs a current text version", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    await expect(asha.send("granted", undefined, "2020-01-01")).rejects.toThrow(
      TRIP_INVITE_ERRORS.consentVersion
    );
    await expect(
      asha.send("granted", { requestId: requestId(), seenTurn: 0 }, "2020-01-01")
    ).rejects.toThrow(TRIP_INVITE_ERRORS.consentVersion);
    expect(await rowsOf(t, child)).toEqual([]);
  });

  test("works after the trip is over and after the invite has expired", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    await asha.send("granted");
    vi.setSystemTime(NOW + 400 * 24 * 60 * 60 * 1000);
    await asha.send("withdrawn");
    expect((await asha.read()).consent).toBe("withdrawn");
  });

  test("the other guardian's many changes never hide a guardian's own choice", async () => {
    const t = harness();
    const trip = await seed(t);
    const child = await childOf(t, trip, {
      fullName: "Kiran Testguest",
      secondGuardianTravellerId: trip.travellerOf.ravi,
    });
    const asha = guardian(t, trip, child);
    const ravi = guardian(t, trip, child, "ravi");
    await asha.send("granted");
    for (let n = 0; n < 11; n += 1) {
      await ravi.send("granted");
      await ravi.send("withdrawn");
    }
    expect((await asha.read()).consent).toBe("granted");
    expect((await ravi.read()).consent).toBe("withdrawn");
  });
});

describe("consent choices that arrive late or out of order", () => {
  test("an older choice from one phone never overrides a newer one from the other", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    const older = { requestId: requestId(), seenTurn: (await asha.read()).turn };
    const newer = { requestId: requestId(), seenTurn: (await asha.read()).turn };
    expect(await asha.send("withdrawn", newer)).toEqual(counted("withdrawn", 1));
    expect(await asha.send("granted", older)).toEqual(notCounted("withdrawn", 1));
    expect((await asha.read()).consent).toBe("withdrawn");
  });

  test("a retry keeps its own answer and one row, and shows the consent as it is now", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    const first = { requestId: requestId(), seenTurn: 0 };
    expect(await asha.send("granted", first)).toEqual(counted("granted", 1));
    expect(await asha.send("granted", first)).toEqual(counted("granted", 1));
    const next = { requestId: requestId(), seenTurn: 1 };
    expect(await asha.send("withdrawn", next)).toEqual(counted("withdrawn", 2));
    expect(await asha.send("granted", first, "2020-01-01")).toEqual(counted("withdrawn", 2));
    expect(await asha.close(first)).toEqual(counted("withdrawn", 2));
    expect((await rowsOf(t, child)).map((row) => row.action)).toEqual(["granted", "withdrawn"]);
  });

  test("a choice that changes nothing counts, is recorded, and beats an older opposite one", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    await asha.send("withdrawn");
    const older = { requestId: requestId(), seenTurn: 1 };
    const same = { requestId: requestId(), seenTurn: 1 };
    expect(await asha.send("withdrawn", same)).toEqual(counted("withdrawn", 2));
    expect(await asha.send("granted", older)).toEqual(notCounted("withdrawn", 2));
    expect(await asha.send("withdrawn", same)).toEqual(counted("withdrawn", 2));
    expect((await rowsOf(t, child)).map((row) => [row.action, row.turn])).toEqual([
      ["withdrawn", 1],
      ["withdrawn", 2],
    ]);
  });

  test("a closed choice the server never saw is refused from then on, and nothing is stored for it", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    const lost = { requestId: requestId(), seenTurn: 0 };
    expect(await asha.close(lost)).toEqual(notCounted("none", 1));
    expect(await asha.close(lost)).toEqual(notCounted("none", 1));
    expect(await asha.send("granted", lost)).toEqual(notCounted("none", 1));
    expect(await asha.read()).toEqual({ consent: "none", turn: 1 });
    expect(await rowsOf(t, child)).toEqual([]);
    const again = { requestId: requestId(), seenTurn: 1 };
    expect(await asha.send("granted", again)).toEqual(counted("granted", 2));
  });

  test("closing one child's choice leaves the other child's alone", async () => {
    const { child, t, trip } = await family();
    const sibling = await childOf(t, trip, { fullName: "Mira Testguest" });
    await guardian(t, trip, child).close({ requestId: requestId(), seenTurn: 0 });
    expect(
      await guardian(t, trip, sibling).send("granted", { requestId: requestId(), seenTurn: 0 })
    ).toEqual(counted("granted", 1));
  });

  test("an old app's call works as before, and an older choice still on its way loses to it", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    expect(await asha.send("granted")).toBeNull();
    expect(await asha.send("withdrawn")).toBeNull();
    const onItsWay = { requestId: requestId(), seenTurn: (await asha.read()).turn };
    // Already withdrawn: no new row, as before, but it is the newer choice.
    expect(await asha.send("withdrawn")).toBeNull();
    expect(await rowsOf(t, child)).toHaveLength(2);
    expect(await asha.send("granted", onItsWay)).toEqual(notCounted("withdrawn", 3));
    expect((await asha.read()).consent).toBe("withdrawn");
  });

  test("the tick on a late invite never turns consent back on after a withdrawal", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    const late = await claimWithTick(t, trip, child);
    await asha.send("granted");
    await asha.send("withdrawn");
    expect(await late()).toEqual({ tripId: trip.tripOf.asha });
    expect((await asha.read()).consent).toBe("withdrawn");
    expect(await rowsOf(t, child)).toHaveLength(2);
    // They can still give it again on the consent screen.
    const again = { requestId: requestId(), seenTurn: (await asha.read()).turn };
    expect(await asha.send("granted", again)).toEqual(counted("granted", 3));
  });

  test("the tick counts on a first claim, and on a trip taken away and claimed again", async () => {
    const { child, t, trip } = await family();
    const revoke = () =>
      actor(t, "ops-head").mutation(api.customerTripInvites.revokeTravellerAccess, {
        travellerId: trip.travellerOf.asha,
      });
    const claimAgain = async () => {
      const { tripId } = await (await claimWithTick(t, trip, child))();
      return { ...trip, tripOf: { ...trip.tripOf, asha: tripId } };
    };
    await revoke();
    const first = await claimAgain();
    expect(first.tripOf.asha).not.toBe(trip.tripOf.asha);
    expect(await guardian(t, first, child).read()).toEqual({ consent: "granted", turn: 1 });
    await guardian(t, first, child).send("withdrawn");
    await revoke();
    const second = await claimAgain();
    expect(await guardian(t, second, child).read()).toEqual({ consent: "granted", turn: 1 });
  });

  test("a choice can be settled after the child or the trip leaves the app", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    const landed = { requestId: requestId(), seenTurn: 0 };
    await asha.send("granted", landed);
    const lost = { requestId: requestId(), seenTurn: 1 };
    await t.run(async (ctx) => {
      await ctx.db.patch("travellers", child, { firstGuardianTravellerId: undefined });
      await ctx.db.patch("jobCards", trip.jobCardId, { appPilot: undefined });
    });
    await expect(asha.send("withdrawn", lost)).rejects.toThrow(
      TRIP_INVITE_ERRORS.consentNotGuardian
    );
    expect(await asha.close(landed)).toEqual(counted("granted", 1));
    expect(await asha.close(lost)).toEqual(notCounted("granted", 2));
  });

  test("a close that can never succeed says so with its own code; being signed out has another", async () => {
    const { child, t, trip } = await family();
    const open = { requestId: requestId(), seenTurn: 0 };
    const close = () => guardian(t, trip, child).close(open);
    await expect(
      t.mutation(api.customerApp.closeParentalConsentChoice, {
        ...open,
        minorTravellerId: child,
        tripId: trip.tripOf.asha,
      })
    ).rejects.toThrow(TRIP_INVITE_ERRORS.unauthorized);

    await t.run((ctx) => ctx.db.delete("travellers", child));
    await expect(close()).rejects.toThrow(TRIP_INVITE_ERRORS.consentNotGuardian);
    await t.run((ctx) => ctx.db.delete("customerJourneyEntitlements", trip.tripOf.asha));
    await expect(close()).rejects.toThrow(TRIP_INVITE_ERRORS.consentNotGuardian);

    const identity = await t.run((ctx) =>
      ctx.db
        .query("authIdentityLinks")
        .withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", "asha"))
        .first()
    );
    const subjectHash = await accountDeletionSubjectHash(identity?.canonicalAuthUserId ?? "");
    await t.run((ctx) =>
      ctx.db.insert("accountDeletionReceipts", {
        confirmationEmail: "skipped",
        deletedAt: NOW,
        erased: {
          authAccounts: 0,
          authSessions: 0,
          authUser: 0,
          authVerifications: 0,
          bookingDocumentFields: 0,
          bookingsDetached: 0,
          entitlementsRevoked: 0,
          feedbackPhotos: 0,
          identityLinks: 0,
          profiles: 0,
          sacredBharatRows: 0,
        },
        subjectHash,
      })
    );
    await expect(close()).rejects.toThrow("ACCOUNT_DELETED");
  });

  test("a deleted child leaves nothing behind on the guardian's trip, and the close is final", async () => {
    const { child, t, trip } = await family();
    const sibling = await childOf(t, trip, { fullName: "Mira Testguest" });
    const landed = { requestId: requestId(), seenTurn: 0 };
    await guardian(t, trip, child).send("granted", landed);
    // Only closed, never counted: this leaves a turn and no consent row.
    const other = { requestId: requestId(), seenTurn: 0 };
    await guardian(t, trip, sibling).close(other);
    const turns = () =>
      t.run(
        async (ctx) =>
          (await ctx.db.get("customerJourneyEntitlements", trip.tripOf.asha))?.consentTurns
      );
    expect(await turns()).toEqual({ [child]: 1, [sibling]: 1 });

    const office = actor(t, "ops-head");
    await office.mutation(api.crm.travellers.remove, { travellerId: child });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await turns()).toEqual({ [sibling]: 1 });
    await expect(guardian(t, trip, child).close(landed)).rejects.toThrow(
      TRIP_INVITE_ERRORS.consentNotGuardian
    );

    await office.mutation(api.crm.jobCards.remove, { jobCardId: trip.jobCardId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await turns()).toEqual({});
    await expect(guardian(t, trip, sibling).close(other)).rejects.toThrow(
      TRIP_INVITE_ERRORS.consentNotGuardian
    );
  });

  test("nobody else can ask about, close or make a choice", async () => {
    const { child, t, trip } = await family();
    const asha = guardian(t, trip, child);
    const mine = { requestId: requestId(), seenTurn: 0 };
    await asha.send("granted", mine);
    const args = { minorTravellerId: child, ...mine, tripId: trip.tripOf.asha };
    await expect(
      actor(t, "ravi").mutation(api.customerApp.closeParentalConsentChoice, args)
    ).rejects.toThrow(TRIP_INVITE_ERRORS.consentNotGuardian);
    await expect(t.mutation(api.customerApp.closeParentalConsentChoice, args)).rejects.toThrow(
      TRIP_INVITE_ERRORS.unauthorized
    );
    // On his own trip he can only ask about himself: Asha's consent is neither shown nor moved.
    expect(await guardian(t, trip, child, "ravi").close(mine)).toEqual(notCounted("none", 1));
    expect(await asha.read()).toEqual({ consent: "granted", turn: 1 });
  });

  test("a reused id, a malformed id and a turn the server never gave are errors, never answers", async () => {
    const { child, t, trip } = await family();
    const sibling = await childOf(t, trip, { fullName: "Mira Testguest" });
    const asha = guardian(t, trip, child);
    const used = { requestId: requestId(), seenTurn: 0 };
    await asha.send("granted", used);
    await expect(asha.send("withdrawn", used)).rejects.toThrow(TRIP_INVITE_ERRORS.consentReused);
    const other = guardian(t, trip, sibling);
    await expect(other.send("granted", used)).rejects.toThrow(TRIP_INVITE_ERRORS.consentReused);
    await expect(other.close(used)).rejects.toThrow(TRIP_INVITE_ERRORS.consentReused);
    const bad: Choice[] = [
      { requestId: "short", seenTurn: 1 },
      { requestId: "x".repeat(65), seenTurn: 1 },
      { requestId: requestId(), seenTurn: 2 },
      { requestId: requestId(), seenTurn: -1 },
      { requestId: requestId(), seenTurn: 0.5 },
      { requestId: requestId(), seenTurn: Number.NaN },
    ];
    for (const choice of bad) {
      await expect(asha.send("withdrawn", choice)).rejects.toThrow(
        TRIP_INVITE_ERRORS.consentChoice
      );
      await expect(asha.close(choice)).rejects.toThrow(TRIP_INVITE_ERRORS.consentChoice);
    }
    expect((await asha.read()).consent).toBe("granted");
  });
});

/** Lehmer's generator: small and seeded, so a failing order can be run again. */
function randomFrom(seedNumber: number) {
  let state = seedNumber * 7919 + 1;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

interface Tap {
  action: Action;
  /** Claims the invite with the tick instead of using the consent screen. */
  claim?: Claim;
  /** The true order of the taps, which only the test knows. */
  order: number;
  requestId: string;
  seenTurn: number;
}
interface Phone {
  turn: number;
  waitingFor: Tap | null;
}
interface Message {
  from: Phone;
  kind: "close" | "send";
  tap: Tap;
}
type Claim = Awaited<ReturnType<typeof claimWithTick>>;
type Ending = "child deleted" | "child leaves" | "nothing";

const ENDINGS: Ending[] = ["nothing", "child leaves", "child deleted"];

/**
 * Plays one random order of taps, reads, retries, losses, closes and late arrivals from two phones
 * of one guardian, with an invite tick and an old app's calls in between. The server is never told
 * the order of the taps, and its clock jumps by hours in both directions.
 */
class Play {
  readonly broken: string[] = [];
  readonly totals = { claimsKeptOff: 0, counted: 0, lateRefused: 0, lost: 0, unchanged: 0 };
  private readonly t: Harness;
  private readonly child: Id<"travellers">;
  private readonly asha: ReturnType<typeof guardian>;
  private readonly outcomes = new Map<string, string>();
  private readonly random: () => number;
  private readonly app: "new" | "old";
  private readonly network: Message[] = [];
  private readonly phones: Phone[] = [0, 1].map(() => ({ turn: 0, waitingFor: null }));
  /** The action of the newest row, by when it was added: the test's own record of the consent. */
  private newest: Action | undefined;
  private newestCounted = -1;
  private rows: Awaited<ReturnType<typeof rowsOf>> = [];
  private taps = 0;
  private turnMoved = false;

  constructor(
    t: Harness,
    trip: Trip,
    child: Id<"travellers">,
    options: { seedNumber: number; app: "new" | "old" }
  ) {
    this.t = t;
    this.child = child;
    this.asha = guardian(t, trip, child);
    this.random = randomFrom(options.seedNumber);
    this.app = options.app;
  }

  private pick<Item>(items: Item[]) {
    return items.splice(Math.floor(this.random() * items.length), 1)[0];
  }

  private newTap(phone: Phone): Tap {
    this.taps += 1;
    return {
      action: this.random() < 0.5 ? "granted" : "withdrawn",
      order: this.taps,
      requestId: requestId(),
      seenTurn: phone.turn,
    };
  }

  /** One outcome per tap for ever, and the state in the answer is the state on the server. */
  private async checkAnswer(tap: Tap, answer: Awaited<ReturnType<typeof this.asha.close>>) {
    const earlier = this.outcomes.get(tap.requestId);
    if (earlier && earlier !== answer.outcome) {
      this.broken.push(`tap ${tap.order}: first ${earlier}, then ${answer.outcome}`);
    }
    this.outcomes.set(tap.requestId, answer.outcome);
    const landed = this.rows.filter((row) => row.requestId === tap.requestId).length;
    if (landed !== (answer.outcome === "counted" ? 1 : 0)) {
      this.broken.push(`tap ${tap.order}: ${answer.outcome} with ${landed} rows`);
    }
    const now = await this.asha.read();
    if (now.consent !== answer.consent || now.turn !== answer.consentTurn) {
      this.broken.push(`tap ${tap.order}: the answer's state is not the server's`);
    }
    if (now.consent !== (this.newest ?? "none")) {
      this.broken.push(`shows ${now.consent}, but the newest row says ${this.newest}`);
    }
  }

  private async rowAdded(tap: Tap) {
    const had = this.rows.length;
    this.rows = await rowsOf(this.t, this.child);
    if (this.rows.length === had) {
      return false;
    }
    this.newest = tap.action;
    return true;
  }

  private noteRows(tap: Tap, before: Action | undefined) {
    // An invite's tick names no turn: it may be late, but never turns consent back on.
    const mayBeLate = tap.claim !== undefined && before !== "withdrawn";
    if (tap.order < this.newestCounted && before !== tap.action && !mayBeLate) {
      this.broken.push(`tap ${tap.order} overrode tap ${this.newestCounted}`);
    }
    this.newestCounted = Math.max(this.newestCounted, tap.order);
    this.totals.counted += 1;
    this.totals.unchanged += before === tap.action ? 1 : 0;
  }

  private async deliver({ from, kind, tap }: Message, answerArrives: boolean) {
    vi.setSystemTime(NOW + Math.floor((this.random() - 0.5) * 12 * 60 * 60 * 1000));
    const before = this.newest;
    let answer: Awaited<ReturnType<typeof this.asha.send>> = null;
    if (tap.claim) {
      await tap.claim();
    } else if (kind === "close") {
      answer = await this.asha.close(tap);
    } else {
      answer = await this.asha.send(tap.action, this.app === "new" ? tap : undefined);
    }
    if (await this.rowAdded(tap)) {
      this.noteRows(tap, before);
    } else if (tap.claim) {
      this.totals.claimsKeptOff += before === "withdrawn" ? 1 : 0;
    } else if (kind === "send" && from.waitingFor !== tap) {
      this.totals.lateRefused += 1;
    }
    if (answer) {
      await this.checkAnswer(tap, answer);
    }
    if (answerArrives && from.waitingFor === tap) {
      from.waitingFor = null;
      from.turn = Math.max(from.turn, answer?.consentTurn ?? 0);
    }
  }

  /** An old app's call: it names no turn, so it is the newest choice when it arrives. */
  private async oldAppCall(phone: Phone) {
    const tap = this.newTap(phone);
    expect(await this.asha.send(tap.action)).toBeNull();
    await this.rowAdded(tap);
    this.newestCounted = tap.order;
  }

  private giveUp(phone: Phone, tap: Tap) {
    if (this.app === "new" && !tap.claim) {
      this.network.push({ from: phone, kind: "close", tap });
    } else {
      // Today's app: it stops waiting, and the call may still be on its way.
      phone.waitingFor = null;
    }
  }

  private async step(claims: Claim[]) {
    const phone = this.phones[this.random() < 0.5 ? 0 : 1];
    if (!phone) {
      return;
    }
    const event = this.random();
    const waiting = phone.waitingFor;
    if (event < 0.15) {
      phone.turn = (await this.asha.read()).turn;
    } else if (event < 0.4 && !waiting) {
      const claim = this.random() < 0.15 ? this.pick(claims) : undefined;
      const tap: Tap = { ...this.newTap(phone), ...(claim && { action: "granted", claim }) };
      phone.waitingFor = tap;
      this.network.push({ from: phone, kind: "send", tap });
    } else if (event < 0.5 && waiting) {
      this.network.push({ from: phone, kind: "send", tap: waiting });
    } else if (event < 0.62 && waiting) {
      this.giveUp(phone, waiting);
    } else if (event < 0.65 && this.app === "new") {
      await this.oldAppCall(phone);
    } else {
      const message = this.pick(this.network);
      if (message && this.random() < 0.15) {
        this.totals.lost += 1;
      } else if (message) {
        await this.deliver(message, this.random() < 0.7);
      }
    }
  }

  private async deliverRest() {
    for (let next = this.pick(this.network); next; next = this.pick(this.network)) {
      await this.deliver(next, false);
    }
  }

  /** The child leaves or is deleted with calls still on their way: closing stays final. */
  private async playEnding(ending: Ending) {
    const open = this.network.filter(({ tap }) => !tap.claim);
    this.turnMoved = (await this.asha.read()).turn > 0;
    await this.t.run(async (ctx) => {
      if (ending === "child leaves") {
        await ctx.db.patch("travellers", this.child, { firstGuardianTravellerId: undefined });
      } else {
        await Promise.all(
          this.rows.map((row) => ctx.db.delete("customerParentalConsents", row._id))
        );
        await ctx.db.delete("travellers", this.child);
      }
    });
    for (const { tap } of open) {
      await expect(this.asha.send(tap.action, tap)).rejects.toThrow(
        TRIP_INVITE_ERRORS.consentNotGuardian
      );
      if (ending === "child leaves") {
        const answer = await this.asha.close(tap);
        const again = await this.asha.close(tap);
        const landed = this.rows.some((row) => row.requestId === tap.requestId);
        if (answer.outcome !== (landed ? "counted" : "not_counted")) {
          this.broken.push(`tap ${tap.order}: closed as ${answer.outcome} after the child left`);
        }
        expect(again).toEqual(answer);
      } else {
        // A turn this guardian had already moved still answers; otherwise it is the final error.
        const closing = this.asha.close(tap);
        if (this.turnMoved) {
          expect((await closing).outcome).toBe("not_counted");
        } else {
          await expect(closing).rejects.toThrow(TRIP_INVITE_ERRORS.consentNotGuardian);
        }
      }
    }
  }

  async run(claims: Claim[], ending: Ending) {
    for (let step = 0; step < 45; step += 1) {
      await this.step(claims);
    }
    if (ending !== "nothing") {
      await this.playEnding(ending);
      return;
    }
    await this.deliverRest();
    if (this.app === "new") {
      // Whatever happened before, a guardian who looks and then withdraws is heard at once.
      const { turn } = await this.asha.read();
      const last = await this.asha.send("withdrawn", { requestId: requestId(), seenTurn: turn });
      if (last?.outcome !== "counted" || last.consent !== "withdrawn") {
        this.broken.push("a fresh withdrawal did not count");
      }
    }
  }
}

async function playMany(app: "new" | "old", runs: number) {
  const t = harness();
  const trip = await seed(t);
  const broken: string[] = [];
  const totals = { claimsKeptOff: 0, counted: 0, lateRefused: 0, lost: 0, unchanged: 0 };
  for (let n = 1; n <= runs; n += 1) {
    const child = await childOf(t, trip, { fullName: `Child ${app} ${n}` });
    const claims = app === "new" ? [await claimWithTick(t, trip, child)] : [];
    const play = new Play(t, trip, child, { app, seedNumber: n });
    await play.run(claims, app === "new" ? (ENDINGS[n % 3] ?? "nothing") : "nothing");
    // A guardian's trip lists 20 children at most, so each order's child leaves after it.
    await t.run(async (ctx) => {
      if (await ctx.db.get("travellers", child)) {
        await ctx.db.patch("travellers", child, { firstGuardianTravellerId: undefined });
      }
    });
    broken.push(...play.broken.map((what) => `order ${n}: ${what}`));
    totals.claimsKeptOff += play.totals.claimsKeptOff;
    totals.counted += play.totals.counted;
    totals.lateRefused += play.totals.lateRefused;
    totals.lost += play.totals.lost;
    totals.unchanged += play.totals.unchanged;
  }
  return { broken, totals };
}

describe("random orders of send, delay, retry and loss from two phones", () => {
  test("a choice never overrides a newer one, and every answer stays true", async () => {
    const { broken, totals } = await playMany("new", 240);
    expect(broken).toEqual([]);
    // The orders really held each kind of trouble.
    expect(totals.counted).toBeGreaterThan(240);
    expect(totals.unchanged).toBeGreaterThan(30);
    expect(totals.lateRefused).toBeGreaterThan(30);
    expect(totals.lost).toBeGreaterThan(30);
    expect(totals.claimsKeptOff).toBeGreaterThan(5);
  }, 120_000);

  test("the same orders catch the call without a choice, which old apps still make", async () => {
    const { broken } = await playMany("old", 30);
    expect(broken.length).toBeGreaterThan(0);
  });
});
