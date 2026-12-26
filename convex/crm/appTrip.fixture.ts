import { convexTest } from "convex-test";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { seedEarlier } from "../seedClock.fixture";
import { modules } from "../test.setup";

// Synthetic data only. One trip open in the phone apps, with two Travel Batches: Asha travels in
// B01 with the tour manager, Ravi in B02.

export const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://day-plans.test";

export const STAFF = {
  "ops-head": { name: "Synthetic Ops Head", roles: ["Operations Head"] },
  /** Has the permission to run operations, but this Job Card is not theirs. */
  "ops-other": { name: "Synthetic Other Ops", roles: ["Operations"] },
  sales: { name: "Synthetic Sales", roles: ["Sales Head"] },
  tm: { name: "Synthetic Tour Manager", roles: ["Tour Manager"] },
} as const;
export type Actor = keyof typeof STAFF | "asha" | "ravi";

export function harness() {
  return convexTest({ modules, schema, transactionLimits: true });
}

export function actor(t: ReturnType<typeof harness>, key: Actor) {
  return t.withIdentity({
    email: `${key}@day-plans.test`,
    issuer: ISSUER,
    subject: key,
    tokenIdentifier: `${ISSUER}|${key}`,
  });
}

export async function seed(t: ReturnType<typeof harness>, { pilot = true } = {}) {
  const backToNow = seedEarlier();
  const seeded = await t.run(async (ctx) => {
    const link = (key: Actor) =>
      ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        legacyAuthUserId: key,
        status: "linked",
        updatedAt: NOW,
      });
    const staffMember = async (key: keyof typeof STAFF) => {
      await link(key);
      return await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        email: `${key}@day-plans.test`,
        emailNormalized: `${key}@day-plans.test`,
        name: STAFF[key].name,
        roles: [...STAFF[key].roles],
        updatedAt: NOW,
      });
    };
    await staffMember("ops-head");
    await staffMember("sales");
    await staffMember("ops-other");
    const tm = await staffMember("tm");
    const proposalId = await ctx.db.insert("proposals", {
      clientName: "Synthetic Dealers Meet",
      createdAt: NOW,
      createdBy: "synthetic",
      itinerarySummary: "Day 1: As sold.",
      preparedBy: "synthetic",
      proposalCode: "PR-DAY-01",
      status: "Accepted",
      updatedAt: NOW,
    });
    const jobCardId = await ctx.db.insert("jobCards", {
      appPilot: {
        changedAt: NOW,
        changedBy: "synthetic",
        changedByName: "Synthetic",
        enabled: pilot,
      },
      clientName: "Synthetic Dealers Meet",
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: "synthetic",
      destination: "Srinagar",
      jobCode: "JC-DAY-01",
      proposalId,
      queryType: "MICE",
      status: "In Operations",
      travelEndDate: "2026-12-12",
      travelStartDate: "2026-12-09",
      updatedAt: NOW,
    });
    const batch = (batchCode: string) =>
      ctx.db.insert("travelBatches", {
        batchCode,
        batchReference: `JC-DAY-01-${batchCode}`,
        confirmedPax: 1,
        createdAt: NOW,
        createdBy: "synthetic",
        jobCardId,
        status: "In Operations",
        travelStartDate: "2026-12-10",
        updatedAt: NOW,
      });
    const batchA = await batch("B01");
    const batchB = await batch("B02");
    const customer = async (key: "asha" | "ravi", travelBatchId: Id<"travelBatches">) => {
      await link(key);
      const travellerId = await ctx.db.insert("travellers", {
        callingStatus: "Pending",
        createdAt: NOW,
        createdBy: "synthetic",
        foodPreference: "Veg",
        fullName: key,
        guestType: "Employee",
        isMinor: false,
        jobCardId,
        paymentType: "Company Paid",
        roomType: "Twin",
        ticketStatus: "Pending Issue",
        travelBatchId,
        updatedAt: NOW,
        visaRequired: false,
        visaStatus: "Not Required",
      });
      const tripId = await ctx.db.insert("customerJourneyEntitlements", {
        authUserId: `${ISSUER}|${key}`,
        capabilities: ["view_confirmed_trip"],
        createdAt: NOW,
        jobCardId,
        role: "traveller",
        source: "trip_invite",
        travellerId,
        updatedAt: NOW,
      });
      return { travellerId, tripId };
    };
    await ctx.db.insert("tourManagerAssignments", {
      callingStatus: "Pending",
      createdAt: NOW,
      createdBy: "synthetic",
      jobCardId,
      name: STAFF.tm.name,
      staffId: tm,
      status: "Assigned",
      travelBatchId: batchA,
      updatedAt: NOW,
    });
    await ctx.db.patch("jobCards", jobCardId, { assignedTourManagerStaffIds: [tm] });
    const asha = await customer("asha", batchA);
    const ravi = await customer("ravi", batchB);
    return {
      batchA,
      batchB,
      jobCardId,
      travellerOf: { asha: asha.travellerId, ravi: ravi.travellerId },
      tripOf: { asha: asha.tripId, ravi: ravi.tripId },
    };
  });
  backToNow();
  return seeded;
}

/** The trip as one of its travellers reads it in the customer app. */
export async function tripAs(
  t: ReturnType<typeof harness>,
  key: "asha" | "ravi",
  tripId: Id<"customerJourneyEntitlements">
) {
  return await actor(t, key).query(api.customerApp.getMyTrip, { referenceNow: NOW, tripId });
}

/** Someone on the trip who is not in the app yet. */
export async function addTraveller(
  t: ReturnType<typeof harness>,
  jobCardId: Id<"jobCards">,
  details: Partial<Doc<"travellers">> & { fullName: string }
) {
  return await t.run((ctx) =>
    ctx.db.insert("travellers", {
      callingStatus: "Pending",
      createdAt: NOW,
      createdBy: "synthetic",
      foodPreference: "Veg",
      guestType: "Employee",
      isMinor: false,
      jobCardId,
      paymentType: "Company Paid",
      roomType: "Twin",
      ticketStatus: "Pending Issue",
      updatedAt: NOW,
      visaRequired: false,
      visaStatus: "Not Required",
      ...details,
    })
  );
}
