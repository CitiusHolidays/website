import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forRandomCases, type RandomCase } from "../../test-helpers/randomCases";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { NOW, outcome, type World, world } from "./groupWrites.fixture";

// Synthetic data only. The rules, whatever order staff work in: a PNR's Issued Seats is the number
// of its tickets that are Issued, an Assigned seat shows on its traveller's tickets, and no ticket
// or seat is left pointing at a PNR or traveller that is gone.

const STATUSES = [
  "Pending Issue",
  "Issued",
  "Issued",
  "Name Change Required",
  "Reissue Required",
  "Cancelled",
  "Refund Pending",
  "Refunded",
] as const satisfies readonly Doc<"tickets">["ticketStatus"][];

async function desk() {
  const lab = await world("head");
  rateLimiterTest.register(lab.t, "rateLimiter");
  return lab;
}

const settle = ({ t }: World) => t.finishAllScheduledFunctions(vi.runAllTimers);

const rows = ({ t }: World) =>
  t.run(async (ctx) => ({
    pnrs: await ctx.db.query("pnrs").collect(),
    seats: await ctx.db.query("seatAllocations").collect(),
    tickets: await ctx.db.query("tickets").collect(),
    travellers: await ctx.db.query("travellers").collect(),
  }));
type Rows = Awaited<ReturnType<typeof rows>>;

/** Each PNR's Issued Seats, beside the tickets that are really Issued on it. */
function seatCounts({ pnrs, tickets }: Rows) {
  return {
    issued: pnrs.map((pnr) => [
      pnr.pnrCode,
      tickets.filter((ticket) => ticket.pnrId === pnr._id && ticket.ticketStatus === "Issued")
        .length,
    ]),
    shown: pnrs.map((pnr) => [pnr.pnrCode, pnr.issuedSeats]),
  };
}

/** Tickets and seats that name a PNR or traveller that no longer exists. */
function orphans({ pnrs, seats, tickets, travellers }: Rows) {
  const known = new Set<string>([...pnrs, ...travellers].map((row) => row._id));
  return [...tickets, ...seats]
    .filter((row) => [row.pnrId, row.travellerId].some((id) => id && !known.has(id)))
    .map((row) => row._id);
}

async function takeStep(lab: World, random: RandomCase) {
  const { actor, jobCardId } = lab;
  const now = await rows(lab);
  const here = <T extends { jobCardId: Id<"jobCards"> }>(list: T[]) =>
    list.filter((row) => row.jobCardId === jobCardId);
  const pnrIds = here(now.pnrs).map((row) => row._id);
  const travellerIds = here(now.travellers).map((row) => row._id);
  const tickets = here(now.tickets);
  const nonIssuedTickets = tickets.filter((ticket) => ticket.ticketStatus !== "Issued");
  const deletableTravellerIds = travellerIds.filter(
    (id) => !tickets.some((ticket) => ticket.travellerId === id && ticket.ticketStatus === "Issued")
  );
  const maybe = (ids: string[]) =>
    ids.length === 0 || random.chance(4) ? undefined : random.pick(ids);
  const ticketStatus = random.pick(STATUSES);
  let assigned: { seatNumber: string; travellerId: Id<"travellers"> } | undefined;
  const steps = {
    "add a ticket": () =>
      actor.mutation(api.crm.ticketing.createTicket, {
        jobCardId,
        paymentType: "Company Paid",
        pnrId: maybe(pnrIds),
        ticketStatus,
        travellerId: maybe(travellerIds),
      }),
    "assign a seat": () => {
      const travellerId = random.pick(travellerIds);
      const seatNumber = `${random.int(1, 40)}C`;
      assigned = { seatNumber, travellerId };
      return actor.mutation(api.crm.ticketing.saveSeatAllocation, {
        jobCardId,
        pnrId: maybe(pnrIds),
        seatNumber,
        status: "Assigned",
        travellerId,
      });
    },
    "change a ticket": () =>
      actor.mutation(api.crm.ticketing.updateTicket, {
        pnrId: random.chance(2) ? (maybe(pnrIds) ?? "") : undefined,
        ticketId: random.pick(tickets)._id,
        ticketStatus: random.chance(2) ? ticketStatus : undefined,
        travellerId: random.chance(4) ? maybe(travellerIds) : undefined,
      }),
    "change a ticket's status": () =>
      actor.mutation(api.crm.ticketing.updateTicketStatus, {
        ticketId: random.pick(tickets)._id,
        ticketStatus,
      }),
    // An issued ticket that is deleted, alone or with its traveller, has its own tests below.
    "delete a ticket that isn't issued": () =>
      actor.mutation(api.crm.ticketing.removeTicket, {
        ticketId: random.pick(nonIssuedTickets)._id,
      }),
    "delete the PNR": () =>
      actor.mutation(api.crm.ticketing.removePnr, { pnrId: random.pick(pnrIds) }),
    "delete the traveller": () =>
      actor.mutation(api.crm.travellers.remove, {
        travellerId: random.pick(deletableTravellerIds),
      }),
  };
  // Only steps whose candidates exist stay pickable; deleting a PNR or traveller is rare here,
  // or the Job Card would soon be empty.
  const pickable = (
    [
      ["add a ticket", true],
      ["assign a seat", travellerIds.length > 0],
      ["change a ticket", tickets.length > 0],
      ["change a ticket's status", tickets.length > 0],
      ["delete a ticket that isn't issued", nonIssuedTickets.length > 0],
      ["delete the PNR", pnrIds.length > 0],
      ["delete the traveller", deletableTravellerIds.length > 0],
    ] as const
  )
    .filter(
      ([name, available]) => available && (!name.startsWith("delete the") || random.chance(12))
    )
    .map(([name]) => [name, steps[name]] as const);
  const [step, run] = random.pick(pickable);
  // Only the mutation promise goes through `outcome`; generator calls above and the assertion
  // below stay outside, so neither is mistaken for a refusal.
  const result = await outcome(run());
  random.note(`${step} (${ticketStatus}): ${result}`);
  const assignment = assigned;
  if (assignment && result === "saved") {
    const after = await rows(lab);
    const theirs = after.tickets.filter((ticket) => ticket.travellerId === assignment.travellerId);
    expect(theirs.map((ticket) => ticket.seatNumber)).toEqual(
      theirs.map(() => assignment.seatNumber)
    );
  }
  await settle(lab);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Issued Seats", () => {
  test("match the issued tickets after any order of steps", { timeout: 60_000 }, async () => {
    await forRandomCases(8, async (random) => {
      const lab = await desk();
      for (let count = 0; count < 20; count += 1) {
        await takeStep(lab, random);
        const now = await rows(lab);
        const { issued, shown } = seatCounts(now);
        expect(shown).toEqual(issued);
        expect(orphans(now)).toEqual([]);
      }
    });
  });

  // Known faults: a deleted ticket keeps its seat, by whichever way it is deleted. Each of these
  // starts to fail once its fault is fixed; drop its `.fails` then, and let the random steps delete
  // any ticket and any traveller.
  describe("go down when", () => {
    async function deskWithIssuedTickets() {
      const lab = await desk();
      const ticketIds: string[] = [];
      for (let count = 0; count < 6; count += 1) {
        const { id } = await lab.actor.mutation(api.crm.ticketing.createTicket, {
          jobCardId: lab.jobCardId,
          paymentType: "Company Paid",
          pnrId: lab.emptyPnrId,
          ticketStatus: "Issued",
          travellerId: lab.mine.withoutVisaId,
        });
        ticketIds.push(id);
      }
      return { lab, ticketIds };
    }

    async function expectSeatsToMatch(lab: World) {
      await settle(lab);
      const { issued, shown } = seatCounts(await rows(lab));
      expect(shown).toEqual(issued);
    }

    test("an issued ticket is cancelled", async () => {
      const { lab, ticketIds } = await deskWithIssuedTickets();
      await lab.actor.mutation(api.crm.ticketing.updateTicketStatus, {
        ticketId: ticketIds[0] ?? "",
        ticketStatus: "Cancelled",
      });
      await expectSeatsToMatch(lab);
    });

    test.fails("an issued ticket is deleted", async () => {
      const { lab, ticketIds } = await deskWithIssuedTickets();
      await lab.actor.mutation(api.crm.ticketing.removeTicket, { ticketId: ticketIds[0] ?? "" });
      await expectSeatsToMatch(lab);
    });

    test.fails("several issued tickets are deleted together", async () => {
      const { lab, ticketIds } = await deskWithIssuedTickets();
      await lab.actor.mutation(api.crm.ticketing.removeManyTickets, { ticketIds });
      await expectSeatsToMatch(lab);
    });

    test.fails("a traveller with issued tickets is deleted", async () => {
      const { lab } = await deskWithIssuedTickets();
      await lab.actor.mutation(api.crm.travellers.remove, { travellerId: lab.mine.withoutVisaId });
      await expectSeatsToMatch(lab);
    });
  });
});

// Two rules Citius set after these tests were written, and the CRM does not keep yet. Each `.fails`
// here starts to fail once its rule is built; drop it then.
describe("A PNR refuses", () => {
  const seat = (lab: World, pnrId: string, travellerId: string) =>
    outcome(
      lab.actor.mutation(api.crm.ticketing.saveSeatAllocation, {
        jobCardId: lab.jobCardId,
        pnrId,
        seatNumber: "14C",
        status: "Assigned",
        travellerId,
      })
    );
  const holding14C = async (lab: World, pnrId: string) =>
    (await rows(lab)).seats.filter((row) => row.pnrId === pnrId && row.seatNumber === "14C").length;

  test.fails("a seat number that another of its travellers has", async () => {
    const lab = await desk();
    await seat(lab, lab.emptyPnrId, lab.mine.travellerId);
    await seat(lab, lab.emptyPnrId, lab.mine.withoutVisaId);
    expect(await holding14C(lab, lab.emptyPnrId)).toBe(1);
  });

  test("no seat number for being taken on another PNR", async () => {
    const lab = await desk();
    expect(await seat(lab, lab.emptyPnrId, lab.mine.travellerId)).toBe("saved");
    expect(await seat(lab, lab.mine.pnrId, lab.mine.withoutVisaId)).toBe("saved");
  });

  /** Issues two tickets, by the given way, on a PNR with one seat. */
  async function issueOneTooMany(issue: (lab: World) => Promise<{ id: string }>) {
    const lab = await desk();
    await lab.t.run((ctx) => ctx.db.patch("pnrs", lab.emptyPnrId, { totalSeats: 1 }));
    await outcome(issue(lab));
    await outcome(issue(lab));
    await settle(lab);
    const { issued } = seatCounts(await rows(lab));
    expect(issued).toContainEqual(["EMPTY", 1]);
  }
  const ticket = (lab: World, ticketStatus: Doc<"tickets">["ticketStatus"]) =>
    lab.actor.mutation(api.crm.ticketing.createTicket, {
      jobCardId: lab.jobCardId,
      paymentType: "Company Paid",
      pnrId: lab.emptyPnrId,
      ticketStatus,
      travellerId: lab.mine.withoutVisaId,
    });

  test.fails("a new issued ticket beyond its Total Seats", async () => {
    await issueOneTooMany((lab) => ticket(lab, "Issued"));
  });

  test.fails("to issue a waiting ticket beyond its Total Seats", async () => {
    await issueOneTooMany(async (lab) => {
      const { id } = await ticket(lab, "Pending Issue");
      return await lab.actor.mutation(api.crm.ticketing.updateTicketStatus, {
        ticketId: id,
        ticketStatus: "Issued",
      });
    });
  });
});
