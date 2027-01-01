import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { isRuntimeObject, isRuntimeString } from "../lib/runtimeValues";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only. What a refused save says about a record outside the person's own lists.
const NOW = Date.parse("2026-12-22T06:00:00Z");
const ISSUER = "https://rd.test";
type Role = Doc<"staffUsers">["roles"][number];
const db = () => convexTest({ modules, schema, transactionLimits: true });
type T = ReturnType<typeof db>;

async function person(t: T, name: string, roles: Role[]) {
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
      roles,
      updatedAt: NOW,
    });
  });
  return { actor: t.withIdentity({ email, issuer: ISSUER, subject: name, tokenIdentifier }), id };
}
const outcome = async (save: Promise<unknown>) =>
  await save.then(
    (answer) =>
      // An answer tells as much as an error does.
      answer && isRuntimeObject(answer) && "changedMeanwhile" in answer
        ? JSON.stringify(answer.changedMeanwhile)
        : "saved",
    (cause) => {
      if (!(cause instanceof ConvexError)) {
        return String(cause);
      }
      return isRuntimeString(cause.data) ? cause.data : JSON.stringify(cause.data);
    }
  );
const meta = { createdAt: NOW, createdBy: "someone", updatedAt: NOW };

/** One Job Card, two Travel Batches; the reader leads batch A only. */
async function trip(roles: Role[]) {
  const t = db();
  const { actor, id: staffId } = await person(t, "guide", roles);
  const ids = await t.run(async (ctx) => {
    const jobCardId = await ctx.db.insert("jobCards", {
      ...meta,
      assignedTourManagerStaffIds: [staffId],
      clientName: "Acme",
      confirmedPax: 2,
      jobCode: "JC-1",
      legacyTourManagerNames: [],
      status: "Open",
    });
    const batch = (batchCode: string) =>
      ctx.db.insert("travelBatches", {
        ...meta,
        batchCode,
        batchReference: `JC-1-${batchCode}`,
        confirmedPax: 1,
        jobCardId,
        status: "Open",
      });
    const [mine, other] = await Promise.all([batch("A"), batch("B")]);
    await ctx.db.insert("tourManagerAssignments", {
      ...meta,
      callingStatus: "Pending",
      jobCardId,
      name: "guide",
      staffId,
      status: "Assigned",
      travelBatchId: mine,
    });
    const travellerId = await ctx.db.insert("travellers", {
      ...meta,
      callingStatus: "Pending",
      contactNo: "+91 90000 11111",
      email: "secret@example.invalid",
      foodPreference: "Veg",
      fullName: "Hidden Guest",
      guestType: "Client",
      jobCardId,
      paymentType: "Company Paid",
      roomType: "Twin",
      specialRequests: "needs insulin",
      ticketStatus: "Pending Issue",
      travelBatchId: other,
      visaRequired: true,
      visaStatus: "Not Started",
    });
    const visaRecordId = await ctx.db.insert("visaRecords", {
      createdAt: NOW,
      jobCardId,
      notes: "refused before",
      status: "Not Started",
      travellerId,
      updatedAt: NOW,
      updatedBy: "x",
    });
    const ticketId = await ctx.db.insert("tickets", {
      ...meta,
      jobCardId,
      paymentType: "Company Paid",
      ticketNumber: "098-777",
      ticketStatus: "Issued",
      travellerId,
    });
    const seatAllocationId = await ctx.db.insert("seatAllocations", {
      ...meta,
      jobCardId,
      notes: "wheelchair",
      seatNumber: "12A",
      status: "Assigned",
      travellerId,
    });
    return { jobCardId, seatAllocationId, ticketId, travellerId, visaRecordId };
  });
  return { actor, t, ...ids };
}
const page = { paginationOpts: { cursor: null, numItems: 20 } };

test("another group's traveller: a refused save holds none of their details", async () => {
  const h = await trip(["Operations", "Tour Manager"]);
  const shown = await h.actor.query(api.crm.travellers.listPage, page);
  expect(shown.page).toEqual([]);
  expect(
    await h.actor.query(api.crm.travellers.getListRow, { travellerId: h.travellerId })
  ).toBeNull();
  const said = await outcome(
    h.actor.mutation(api.crm.travellers.update, {
      answersClash: true,
      seen: { contactNo: "x", email: "x", specialRequests: "x" },
      travellerId: h.travellerId,
    })
  );
  expect(said).not.toMatch(/90000|secret|insulin/);
});
test("another group's visa record: the same", async () => {
  const h = await trip(["Operations", "Tour Manager"]);
  expect((await h.actor.query(api.crm.visa.list, page)).page).toEqual([]);
  const said = await outcome(
    h.actor.mutation(api.crm.visa.updateRecord, {
      answersClash: true,
      seen: { notes: "x" },
      visaRecordId: h.visaRecordId,
    })
  );
  expect(said).not.toMatch(/refused before/);
});
test("another group's ticket and seat: the same", async () => {
  const h = await trip(["Ticketing", "Tour Manager"]);
  expect((await h.actor.query(api.crm.ticketing.listTickets, page)).page).toEqual([]);
  const said = [
    await outcome(
      h.actor.mutation(api.crm.ticketing.updateTicket, {
        answersClash: true,
        seen: { ticketNumber: "x" },
        ticketId: h.ticketId,
      })
    ),
    await outcome(
      h.actor.mutation(api.crm.ticketing.updateSeatAllocation, {
        answersClash: true,
        seatAllocationId: h.seatAllocationId,
        seen: { notes: "x" },
      })
    ),
  ].join();
  expect(said).not.toMatch(/098-777|wheelchair/);
});

async function sharedProposal() {
  const t = db();
  const { actor, id: staffId } = await person(t, "costing", ["Contracting"]);
  const ids = await t.run(async (ctx) => {
    const query = (queryCode: string, clientName: string, own: boolean) =>
      ctx.db.insert("queries", {
        ...meta,
        clientName,
        contractingOwnerId: own ? staffId : undefined,
        contractingOwnerName: own ? "costing" : undefined,
        contractingStatus: "Query Received",
        destination: "Bali",
        paxCount: 2,
        queryCode,
        queryType: "MICE",
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
      });
    const mine = await query("Q-MINE", "Acme", true);
    const next = await query("Q-NEXT", "Acme", true);
    const hidden = await query("Q-HIDDEN", "Rival", false);
    const proposalId = await ctx.db.insert("proposals", {
      ...meta,
      clientName: "Acme",
      preparedBy: "someone",
      proposalCode: "P-1",
      queryId: mine,
      status: "Draft",
    });
    for (const queryId of [mine, hidden]) {
      const row = await ctx.db.get("queries", queryId);
      await ctx.db.insert("proposalQueryLinks", {
        contractingOwnerId: row?.contractingOwnerId,
        createdAt: NOW,
        createdBy: "someone",
        proposalId,
        queryId,
        queryType: "MICE",
      });
    }
    return { hidden, mine, next, proposalId };
  });
  return { actor, t, ...ids };
}
test("adding a Query to a proposal keeps the ones that are not listed", async () => {
  const h = await sharedProposal();
  const shown = await h.actor.query(api.crm.proposals.listLinkedQueriesPage, {
    ...page,
    proposalId: h.proposalId,
  });
  const opened = shown.page.map((row) => String(row.id));
  expect(opened).toEqual([String(h.mine)]);
  const said = await outcome(
    h.actor.mutation(api.crm.proposals.update, {
      answersClash: true,
      clientName: "Acme",
      proposalId: h.proposalId,
      queryIds: [...opened, String(h.next)],
      seen: { clientName: "Acme", queryIds: opened },
    })
  );
  expect(said).not.toContain(String(h.hidden));
  expect(said).toBe("saved");
});
test("other fields of that proposal still save", async () => {
  const h = await sharedProposal();
  expect(
    await outcome(
      h.actor.mutation(api.crm.proposals.update, {
        answersClash: true,
        proposalId: h.proposalId,
        seen: { sellingPrice: null },
        sellingPrice: 100,
      })
    )
  ).toBe("saved");
});

test("a minor's guardian in another group stays out of every answer", async () => {
  const h = await trip(["Operations", "Tour Manager"]);
  const minorId = await h.t.run(async (ctx) => {
    const guardian = await ctx.db.get("travellers", h.travellerId);
    const mine = (await ctx.db.query("travelBatches").collect()).find((b) => b.batchCode === "A");
    if (!(guardian && mine)) {
      throw new Error("fixture");
    }
    const { _creationTime, _id, ...rest } = guardian;
    return await ctx.db.insert("travellers", {
      ...rest,
      contactNo: undefined,
      email: undefined,
      firstGuardianTravellerId: _id,
      fullName: "Young Guest",
      isMinor: true,
      specialRequests: undefined,
      travelBatchId: mine._id,
    });
  });
  const shown = (await h.actor.query(api.crm.travellers.listPage, page)).page;
  expect(shown.map((row) => row.id)).toEqual([minorId]);
  expect(shown[0]?.guardians).toEqual([]);
  // The page does not list a guardian of another group, so a save that names none is right.
  const said = await outcome(
    h.actor.mutation(api.crm.travellers.update, {
      answersClash: true,
      seen: { guardianTravellerIds: [] },
      travellerId: String(shown[0]?.id),
    })
  );
  expect(said).toBe("saved");
  const guessed = await outcome(
    h.actor.mutation(api.crm.travellers.update, {
      answersClash: true,
      seen: { guardianTravellerIds: ["x"] },
      travellerId: String(shown[0]?.id),
    })
  );
  expect(guessed).toContain('"now":{"guardianTravellerIds":[]}');
  expect(guessed).not.toContain(h.travellerId);
  // The guardian's own record has the plain refusal of every other row of that group.
  expect(
    await outcome(
      h.actor.mutation(api.crm.travellers.update, {
        answersClash: true,
        seen: { contactNo: "x" },
        travellerId: h.travellerId,
      })
    )
  ).toBe("FORBIDDEN");
});
test("a person with office access to the Job Card sees and saves all of it", async () => {
  const h = await trip(["Operations Head"]);
  expect(
    await outcome(
      h.actor.mutation(api.crm.travellers.update, {
        answersClash: true,
        email: "new@example.invalid",
        seen: { email: "secret@example.invalid" },
        travellerId: h.travellerId,
      })
    )
  ).toBe("saved");
});
