import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import type { Doc, Id } from "../_generated/dataModel";
import { isRuntimeString } from "../lib/runtimeValues";
import schema from "../schema";
import { modules } from "../test.setup";
import { everyValueOf } from "./importSavedValues";

// Synthetic data only. One Job Card in two groups, and a second Job Card with a group of its own.
// Everybody below can open the first Job Card; what differs is how much of it is theirs.

export const NOW = Date.parse("2026-12-22T06:00:00Z");
const ISSUER = "https://group-writes.test";

export const PEOPLE = {
  admin: ["Admin"],
  /** The app login of an external tour manager, who leads group A. */
  external: ["Tour Manager"],
  head: ["Operations Head", "Head of Ticketing"],
  /** Also in Operations and Ticketing, but on this Job Card only as the tour manager of group A. */
  oneGroup: ["Tour Manager", "Operations", "Ticketing"],
  /** A Head whose Cement role narrows them to their own Job Cards: here, group A. */
  oneGroupHead: ["Tour Manager", "Operations Head", "Head of Ticketing", "Operations Cement"],
  owner: ["Operations", "Ticketing"],
  /** Leads group A and has no other role. */
  tourManager: ["Tour Manager"],
  /** Tour manager of the whole Job Card: the assignment names no group. */
  wholeTrip: ["Tour Manager", "Operations", "Ticketing"],
} satisfies Record<string, Doc<"staffUsers">["roles"]>;
export type Who = keyof typeof PEOPLE;

const testDb = (limits: Record<string, number> | true) =>
  convexTest({ modules, schema, transactionLimits: limits });
type TestDb = ReturnType<typeof testDb>;

const stamps = { createdAt: NOW, createdBy: "someone", updatedAt: NOW };

async function person(t: TestDb, name: Who) {
  const email = `${name}@example.invalid`;
  const tokenIdentifier = `${ISSUER}|${name}`;
  const id = await t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: tokenIdentifier,
      createdAt: NOW,
      legacyAuthUserId: name,
      status: "linked",
      updatedAt: NOW,
    });
    return await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: tokenIdentifier,
      createdAt: NOW,
      email,
      emailNormalized: email,
      name,
      roles: PEOPLE[name],
      updatedAt: NOW,
    });
  });
  return { actor: t.withIdentity({ email, issuer: ISSUER, subject: name, tokenIdentifier }), id };
}

const addJob = (t: TestDb, jobCode: string, fields: Partial<Doc<"jobCards">> = {}) =>
  t.run((ctx) =>
    ctx.db.insert("jobCards", {
      ...stamps,
      appPilot: { changedAt: NOW, changedBy: "x", changedByName: "x", enabled: true },
      clientName: "Acme",
      confirmedPax: 2,
      jobCode,
      queryType: "Cement",
      status: "Open",
      ...fields,
    })
  );

export const addTraveller = (
  t: TestDb,
  jobCardId: Id<"jobCards">,
  fullName: string,
  fields: Partial<Doc<"travellers">> = {}
) =>
  t.run(async (ctx) => {
    const id = await ctx.db.insert("travellers", {
      ...stamps,
      callingStatus: "Pending",
      contactNo: "+910000000001",
      foodPreference: "Veg",
      fullName,
      guestType: "Employee",
      importKey: `key-${fullName}`,
      isMinor: false,
      jobCardId,
      paymentType: "Company Paid",
      roomType: "Twin",
      specialRequests: "Wheelchair",
      ticketStatus: "Pending Issue",
      visaRequired: true,
      visaStatus: "Not Started",
      ...fields,
    });
    // As an upload saved them, and nobody touched them since.
    const saved = await ctx.db.get("travellers", id);
    if (saved) {
      await ctx.db.patch("travellers", id, { importedValues: await everyValueOf(saved) });
    }
    return id;
  });

const addPnr = (t: TestDb, jobCardId: Id<"jobCards">, pnrCode: string) =>
  t.run((ctx) =>
    ctx.db.insert("pnrs", {
      ...stamps,
      airline: "",
      issuedSeats: 0,
      jobCardId,
      pnrCode,
      route: "DEL-DXB",
      status: "Active",
      totalSeats: 9,
    })
  );

/** What one group has. Without a code: the rows of a Job Card that name no group or traveller. */
async function addRows(t: TestDb, jobCardId: Id<"jobCards">, code?: string) {
  const travelBatchId = code
    ? await t.run((ctx) =>
        ctx.db.insert("travelBatches", {
          ...stamps,
          batchCode: code,
          batchReference: `JC / ${code}`,
          confirmedPax: 1,
          jobCardId,
          status: "Open",
        })
      )
    : undefined;
  const name = code ?? "Nobody";
  const travellerId = await addTraveller(t, jobCardId, `Traveller ${name}`, { travelBatchId });
  const withoutVisaId = await addTraveller(t, jobCardId, `Newcomer ${name}`, { travelBatchId });
  const pnrId = await addPnr(t, jobCardId, `PNR${name.toUpperCase()}`);
  const rows = await t.run(async (ctx) => {
    const named = code ? travellerId : undefined;
    return {
      flightGroupId: await ctx.db.insert("flightGroups", {
        ...stamps,
        airline: "AI",
        departureDate: "2027-01-01",
        flightNumber: "AI1",
        importKey: `${name.toLowerCase()}|0`,
        jobCardId,
        name: `Flights ${name}`,
        route: "DEL - DXB",
        totalSeats: 0,
        travelBatchId,
      }),
      hotelId: await ctx.db.insert("hotels", {
        ...stamps,
        jobCardId,
        name: `Hotel ${name}`,
        travelBatchId,
      }),
      seatAllocationId: await ctx.db.insert("seatAllocations", {
        ...stamps,
        jobCardId,
        notes: "Near the exit",
        seatNumber: "12A",
        status: "Held",
        travellerId: named,
      }),
      ticketId: await ctx.db.insert("tickets", {
        ...stamps,
        jobCardId,
        paymentType: "Company Paid",
        pnrId,
        ticketNumber: "098-1",
        ticketStatus: "Pending Issue",
        travellerId: named,
      }),
      visaRecordId: await ctx.db.insert("visaRecords", {
        createdAt: NOW,
        jobCardId,
        notes: "Refused in 2019",
        status: "Not Started",
        travellerId,
        updatedAt: NOW,
        updatedBy: "someone",
      }),
    };
  });
  return { ...rows, pnrId, travelBatchId: travelBatchId ?? "", travellerId, withoutVisaId };
}
export type Rows = Awaited<ReturnType<typeof addRows>>;

export async function world(who: Who, limits: Record<string, number> | true = true) {
  const t = testDb(limits);
  const { actor, id } = await person(t, who);
  const isExternal = who === "external";
  const isTourManager = PEOPLE[who].some((role) => role === "Tour Manager");
  const jobCardId = await addJob(t, "JC-1", {
    assignedTourManagerStaffIds: isTourManager && !isExternal ? [id] : [],
    externalTourManagerStaffIds: isExternal ? [id] : [],
    legacyTourManagerNames: [],
    operationsOwnerId: who === "owner" ? id : undefined,
  });
  const otherJobCardId = await addJob(t, "JC-2", { legacyTourManagerNames: [] });
  const mine = await addRows(t, jobCardId, "A");
  const theirs = await addRows(t, jobCardId, "B");
  const nobodys = await addRows(t, jobCardId);
  const elsewhere = await addRows(t, otherJobCardId, "C");
  const sharedPnrId = await addPnr(t, jobCardId, "SHARED");
  const emptyPnrId = await addPnr(t, jobCardId, "EMPTY");
  const more = await t.run(async (ctx) => {
    await Promise.all(
      [mine.travellerId, theirs.travellerId].map((travellerId) =>
        ctx.db.insert("tickets", {
          ...stamps,
          jobCardId,
          paymentType: "Company Paid",
          pnrId: sharedPnrId,
          ticketNumber: "098-2",
          ticketStatus: "Pending Issue",
          travellerId,
        })
      )
    );
    const externalProfileId = isExternal
      ? await ctx.db.insert("externalTourManagerProfiles", {
          active: true,
          createdAt: NOW,
          createdBy: "someone",
          destinations: [],
          email: "external@example.invalid",
          emailNormalized: "external@example.invalid",
          experienceSummary: "",
          experienceYears: null,
          name: "external",
          phone: "",
          phoneNormalized: "",
          reportedPastTours: null,
          reportedPastToursNote: "",
          reportedPastToursSource: "self_reported",
          staffId: id,
          updatedAt: NOW,
          updatedBy: "someone",
        })
      : undefined;
    if (externalProfileId) {
      await ctx.db.patch("staffUsers", id, { externalTourManagerProfileId: externalProfileId });
    }
    const assign = (fields: Partial<Doc<"tourManagerAssignments">>) =>
      ctx.db.insert("tourManagerAssignments", {
        ...stamps,
        callingStatus: "Pending",
        jobCardId,
        name: "A colleague",
        status: "Assigned",
        ...fields,
      });
    if (isTourManager) {
      await assign({
        externalProfileId,
        name: who,
        staffId: id,
        travelBatchId:
          who === "wholeTrip"
            ? undefined
            : (ctx.db.normalizeId("travelBatches", mine.travelBatchId) ?? undefined),
      });
    }
    return {
      assignmentId: await assign({
        status: "Inactive",
        travelBatchId: ctx.db.normalizeId("travelBatches", theirs.travelBatchId) ?? undefined,
      }),
      colleagueId: await ctx.db.insert("staffUsers", {
        active: true,
        createdAt: NOW,
        email: "colleague@example.invalid",
        emailNormalized: "colleague@example.invalid",
        name: "Colleague",
        roles: ["Operations", "Ticketing", "Contracting"],
        updatedAt: NOW,
      }),
      taskId: await ctx.db.insert("checklistTasks", {
        ...stamps,
        category: "Operations",
        completed: false,
        jobCardId,
        title: "Call the coach company",
      }),
    };
  });
  return {
    ...more,
    actor,
    elsewhere,
    emptyPnrId,
    jobCardId,
    mine,
    nobodys,
    otherJobCardId,
    sharedPnrId,
    staffId: id,
    t,
    theirs,
  };
}
export type World = Awaited<ReturnType<typeof world>>;

/** Every row of the tables a refused write could have touched. */
export async function everything({ t }: World) {
  return await t.run(async (ctx) => {
    const tables = [
      "activityLogs",
      "checklistTasks",
      "fieldAnnouncements",
      "fieldHeadcountStops",
      "flightGroups",
      "flightSegments",
      "hotels",
      "jobCards",
      "notifications",
      "passportDetails",
      "pnrs",
      "seatAllocations",
      "tickets",
      "tourManagerAssignments",
      "travelBatches",
      "travelerFeedbackRequests",
      "travellers",
      "vendors",
      "visaRecords",
    ] as const;
    return await Promise.all(tables.map((table) => ctx.db.query(table).collect()));
  });
}

/** "saved", or the words the person is refused with. */
export async function outcome(write: Promise<unknown>) {
  return await write.then(
    () => "saved",
    (cause: unknown) => {
      if (cause instanceof ConvexError && isRuntimeString(cause.data)) {
        return cause.data;
      }
      return cause instanceof Error ? cause.message : String(cause);
    }
  );
}
