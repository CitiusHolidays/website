import type { Infer } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  everything,
  NOW,
  outcome,
  PEOPLE,
  type Rows,
  type Who,
  type World,
  world,
} from "./groupWrites.fixture";
import type { internalPassengerImportRow } from "./importRowValidators";

// Synthetic data only. Who may write what on a Job Card with two groups. A person who is there only
// as the tour manager of one group writes only in that group, whatever else their roles allow: the
// group a row is in now, and the group it would go to.

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", btoa("0".repeat(32)));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Answers = Record<Who, string>;
const NO = "FORBIDDEN";
const all = (answer: string) => ({
  admin: answer,
  external: answer,
  head: answer,
  oneGroup: answer,
  oneGroupHead: answer,
  owner: answer,
  tourManager: answer,
  wholeTrip: answer,
});
/** Everybody whose roles allow the write at all. */
const ANYONE = { ...all("saved"), external: NO, tourManager: NO };
/** Only who has the whole Job Card. */
const WHOLE = { ...ANYONE, oneGroup: NO, oneGroupHead: NO };
const HEADS = { ...all(NO), admin: "saved", head: "saved" };
/** The phone app: every tour manager, in their own group. */
const FIELD_OWN = all("saved");
/** The same, where one group's tour manager is told in words what to do. */
const wholeOr = (words: string) => ({ ...WHOLE, oneGroup: words, oneGroupHead: words });
const ROW = wholeOr("This row cannot be saved for your group. Ask Operations of this trip.");
/** Nobody can link rows of two Job Cards. Who has one group learns nothing about the other row. */
const never = (reason: string) => ({
  ...all(reason),
  external: NO,
  oneGroup: NO,
  oneGroupHead: NO,
  tourManager: NO,
});
/** The Job Card's own plan: its owners, collaborators and Heads. */
const editors = (reason: string) => ({
  ...all("saved"),
  external: NO,
  oneGroup: reason,
  oneGroupHead: NO,
  tourManager: NO,
  wholeTrip: reason,
});

type Saved = Promise<object | string | null | undefined>;
type Write = (w: World) => Saved;
type Case = [name: string, answers: Answers, write: Write, prepare?: (w: World) => Promise<void>];

const traveller = {
  foodPreference: "Veg",
  fullName: "Someone New",
  guestType: "Client",
  paymentType: "Company Paid",
  roomType: "Twin",
  visaRequired: false,
} as const;

/** The three places a row can be in: the person's group, the other group, and no group. */
const places = (name: string, write: (w: World, rows: Rows) => Saved, whole = WHOLE): Case[] => [
  [`${name}: own group`, ANYONE, (w) => write(w, w.mine)],
  [`${name}: another group`, whole, (w) => write(w, w.theirs)],
  [`${name}: no group`, whole, (w) => write(w, w.nobodys)],
];

const m = {
  hotels: api.crm.ops,
  tickets: api.crm.ticketing,
  travellers: api.crm.travellers,
  visa: api.crm.visa,
};

const TRAVELLERS: Case[] = [
  ...places("travellers.create", ({ actor, jobCardId }, { travelBatchId }) =>
    actor.mutation(m.travellers.create, { ...traveller, jobCardId, travelBatchId })
  ),
  [
    "travellers.create: a group of another Job Card",
    never("Travel Batch must belong to the selected Job Card"),
    ({ actor, elsewhere, jobCardId }) =>
      actor.mutation(m.travellers.create, {
        ...traveller,
        jobCardId,
        travelBatchId: elsewhere.travelBatchId,
      }),
  ],
  [
    "travellers.create: a guardian of another group",
    WHOLE,
    ({ actor, jobCardId, mine, theirs }) =>
      actor.mutation(m.travellers.create, {
        ...traveller,
        guardianTravellerIds: [theirs.travellerId],
        isMinor: true,
        jobCardId,
        travelBatchId: mine.travelBatchId,
      }),
  ],
  ...places("travellers.update", ({ actor }, { travellerId }) =>
    actor.mutation(m.travellers.update, { specialRequests: "Aisle seat", travellerId })
  ),
  [
    "travellers.update: own traveller into another group",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.travellers.update, {
        travelBatchId: theirs.travelBatchId,
        travellerId: mine.travellerId,
      }),
  ],
  [
    "travellers.update: own traveller out of every group",
    WHOLE,
    ({ actor, mine }) =>
      actor.mutation(m.travellers.update, { travelBatchId: "", travellerId: mine.travellerId }),
  ],
  [
    "travellers.update: another group's traveller into the own group",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.travellers.update, {
        travelBatchId: mine.travelBatchId,
        travellerId: theirs.travellerId,
      }),
  ],
  [
    "travellers.update: into a group of another Job Card",
    never("Travel Batch must belong to the selected Job Card"),
    ({ actor, elsewhere, mine }) =>
      actor.mutation(m.travellers.update, {
        travelBatchId: elsewhere.travelBatchId,
        travellerId: mine.travellerId,
      }),
  ],
  [
    "travellers.update: a guardian of another group",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.travellers.update, {
        guardianTravellerIds: [theirs.travellerId],
        isMinor: true,
        travellerId: mine.travellerId,
      }),
  ],
  [
    "travellers.update: a guardian of the own group",
    ANYONE,
    ({ actor, mine }) =>
      actor.mutation(m.travellers.update, {
        guardianTravellerIds: [mine.withoutVisaId],
        isMinor: true,
        travellerId: mine.travellerId,
      }),
  ],
  ...places("travellers.updateCallingStatus", ({ actor }, { travellerId }) =>
    actor.mutation(m.travellers.updateCallingStatus, { callingStatus: "Done", travellerId })
  ),
  ...places("travellers.remove", ({ actor }, { travellerId }) =>
    actor.mutation(m.travellers.remove, { travellerId })
  ),
  [
    "travellers.remove: own traveller, guardian of a minor in another group",
    wholeOr("You cannot delete this traveller. Ask Operations of this trip."),
    ({ actor, mine }) => actor.mutation(m.travellers.remove, { travellerId: mine.travellerId }),
    async ({ mine, t, theirs }) => {
      await t.run((ctx) =>
        ctx.db.patch("travellers", theirs.withoutVisaId, {
          firstGuardianTravellerId: mine.travellerId,
          isMinor: true,
        })
      );
    },
  ],
  [
    "travellers.removeMany: own and another group's",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.travellers.removeMany, {
        travellerIds: [mine.travellerId, theirs.travellerId],
      }),
  ],
];

const VISA: Case[] = [
  ...places("visa.create", ({ actor }, { withoutVisaId }) =>
    actor.mutation(m.visa.create, { travellerId: withoutVisaId })
  ),
  ...places("visa.updateStatus", ({ actor }, { visaRecordId }) =>
    actor.mutation(m.visa.updateStatus, { status: "Submitted", visaRecordId })
  ),
  ...places("visa.updateRecord", ({ actor }, { visaRecordId }) =>
    actor.mutation(m.visa.updateRecord, { notes: "Call again", visaRecordId })
  ),
  ...places("visa.remove", ({ actor }, { visaRecordId }) =>
    actor.mutation(m.visa.remove, { visaRecordId })
  ),
  [
    "visa.removeMany: own and another group's",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.visa.removeMany, {
        visaRecordIds: [mine.visaRecordId, theirs.visaRecordId],
      }),
  ],
];

const ticket = { paymentType: "Company Paid", ticketStatus: "Issued" } as const;
const seat = { seatNumber: "14C", status: "Assigned" } as const;
/** `nobodys` rows name no traveller at all. */
const namedBy = (w: World, rows: Rows) => (rows === w.nobodys ? undefined : rows.travellerId);

const TICKETS: Case[] = [
  ...places("ticketing.createTicket", (w, rows) =>
    w.actor.mutation(m.tickets.createTicket, {
      ...ticket,
      jobCardId: w.jobCardId,
      travellerId: namedBy(w, rows),
    })
  ),
  [
    "ticketing.createTicket: own traveller on a PNR two groups use",
    ANYONE,
    ({ actor, jobCardId, mine, sharedPnrId }) =>
      actor.mutation(m.tickets.createTicket, {
        ...ticket,
        jobCardId,
        pnrId: sharedPnrId,
        travellerId: mine.travellerId,
      }),
  ],
  [
    "ticketing.createTicket: a traveller of another Job Card",
    never("Traveller does not belong to this Job Card"),
    ({ actor, elsewhere, jobCardId }) =>
      actor.mutation(m.tickets.createTicket, {
        ...ticket,
        jobCardId,
        travellerId: elsewhere.travellerId,
      }),
  ],
  ...places("ticketing.updateTicket", ({ actor }, { ticketId }) =>
    actor.mutation(m.tickets.updateTicket, { ticketId, ticketNumber: "098-9" })
  ),
  [
    "ticketing.updateTicket: own ticket to another group's traveller",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.tickets.updateTicket, {
        ticketId: mine.ticketId,
        travellerId: theirs.travellerId,
      }),
  ],
  [
    "ticketing.updateTicket: own ticket to nobody",
    WHOLE,
    ({ actor, mine }) =>
      actor.mutation(m.tickets.updateTicket, { ticketId: mine.ticketId, travellerId: "" }),
  ],
  [
    "ticketing.updateTicket: another group's ticket to the own traveller",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.tickets.updateTicket, {
        ticketId: theirs.ticketId,
        travellerId: mine.travellerId,
      }),
  ],
  [
    "ticketing.updateTicket: own ticket to a traveller of another Job Card",
    never("Traveller does not belong to this Job Card"),
    ({ actor, elsewhere, mine }) =>
      actor.mutation(m.tickets.updateTicket, {
        ticketId: mine.ticketId,
        travellerId: elsewhere.travellerId,
      }),
  ],
  ...places("ticketing.updateTicketStatus", ({ actor }, { ticketId }) =>
    actor.mutation(m.tickets.updateTicketStatus, { ticketId, ticketStatus: "Issued" })
  ),
  ...places("ticketing.removeTicket", ({ actor }, { ticketId }) =>
    actor.mutation(m.tickets.removeTicket, { ticketId })
  ),
  [
    "ticketing.removeManyTickets: own and another group's",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.tickets.removeManyTickets, { ticketIds: [mine.ticketId, theirs.ticketId] }),
  ],
];

const SEATS: Case[] = [
  ...places("ticketing.saveSeatAllocation", (w, rows) =>
    w.actor.mutation(m.tickets.saveSeatAllocation, {
      ...seat,
      jobCardId: w.jobCardId,
      travellerId: namedBy(w, rows),
    })
  ),
  [
    "ticketing.saveSeatAllocation: a traveller of another Job Card",
    never("Traveller does not belong to this Job Card"),
    ({ actor, elsewhere, jobCardId }) =>
      actor.mutation(m.tickets.saveSeatAllocation, {
        ...seat,
        jobCardId,
        travellerId: elsewhere.travellerId,
      }),
  ],
  ...places("ticketing.updateSeatAllocation", ({ actor }, { seatAllocationId }) =>
    actor.mutation(m.tickets.updateSeatAllocation, { notes: "Window", seatAllocationId })
  ),
  [
    "ticketing.updateSeatAllocation: own seat to another group's traveller",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.tickets.updateSeatAllocation, {
        seatAllocationId: mine.seatAllocationId,
        travellerId: theirs.travellerId,
      }),
  ],
  [
    "ticketing.updateSeatAllocation: own seat to nobody",
    WHOLE,
    ({ actor, mine }) =>
      actor.mutation(m.tickets.updateSeatAllocation, {
        seatAllocationId: mine.seatAllocationId,
        travellerId: "",
      }),
  ],
  [
    "ticketing.updateSeatAllocation: another group's seat to the own traveller",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.tickets.updateSeatAllocation, {
        seatAllocationId: theirs.seatAllocationId,
        travellerId: mine.travellerId,
      }),
  ],
  ...places("ticketing.removeSeatAllocation", ({ actor }, { seatAllocationId }) =>
    actor.mutation(m.tickets.removeSeatAllocation, { seatAllocationId })
  ),
  [
    "ticketing.removeManySeatAllocations: own and another group's",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.tickets.removeManySeatAllocations, {
        seatAllocationIds: [mine.seatAllocationId, theirs.seatAllocationId],
      }),
  ],
];

const madeByOneself = async ({ staffId, t }: World, pnrId: Id<"pnrs">) => {
  await t.run(async (ctx) => {
    const createdBy = (await ctx.db.get("staffUsers", staffId))?.authUserId;
    await ctx.db.patch("pnrs", pnrId, { createdBy });
  });
};
/** A PNR names no group: one group's tour manager changes only one they made, with nobody else on it. */
const pnrs = (name: string, write: (w: World, pnrId: Id<"pnrs">) => Saved): Case[] => {
  const on: [who: string, own: Answers, id: (w: World) => Id<"pnrs">][] = [
    ["only the own group is", ANYONE, (w) => w.mine.pnrId],
    ["nobody is", ANYONE, (w) => w.emptyPnrId],
    ["another group is", WHOLE, (w) => w.theirs.pnrId],
    ["two groups are", WHOLE, (w) => w.sharedPnrId],
    ["a ticket without a traveller is", WHOLE, (w) => w.nobodys.pnrId],
  ];
  return on.flatMap(([who, own, id]): Case[] => [
    [`${name}: ${who} on it, a colleague made it`, WHOLE, (w) => write(w, id(w))],
    [
      `${name}: ${who} on it, made by oneself`,
      own,
      (w) => write(w, id(w)),
      (w) => madeByOneself(w, id(w)),
    ],
  ]);
};

const PNRS: Case[] = [
  [
    "ticketing.createPnr",
    ANYONE,
    ({ actor, jobCardId }) =>
      actor.mutation(m.tickets.createPnr, {
        airline: "AI",
        jobCardId,
        pnrCode: "NEW1",
        route: "DEL-DXB",
        totalSeats: 4,
      }),
  ],
  ...pnrs("ticketing.updatePnr", ({ actor }, pnrId) =>
    actor.mutation(m.tickets.updatePnr, { pnrId, route: "BOM-DXB" })
  ),
  [
    "ticketing.updatePnr: a seat of another group is on it",
    WHOLE,
    ({ actor, emptyPnrId }) =>
      actor.mutation(m.tickets.updatePnr, { pnrId: emptyPnrId, route: "BOM-DXB" }),
    async ({ emptyPnrId, t, theirs }) => {
      await t.run((ctx) =>
        ctx.db.patch("seatAllocations", theirs.seatAllocationId, { pnrId: emptyPnrId })
      );
    },
  ],
  ...pnrs("ticketing.removePnr", ({ actor }, pnrId) =>
    actor.mutation(m.tickets.removePnr, { pnrId })
  ),
  [
    "ticketing.removeManyPnrs: own and another group's",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.tickets.removeManyPnrs, { pnrIds: [mine.pnrId, theirs.pnrId] }),
  ],
];

const HOTELS: Case[] = [
  ...places("ops.createHotel", ({ actor, jobCardId }, { travelBatchId }) =>
    actor.mutation(m.hotels.createHotel, { jobCardId, name: "Taj", travelBatchId })
  ),
  [
    "ops.createHotel: a group of another Job Card",
    never("Travel Batch must belong to the selected Job Card"),
    ({ actor, elsewhere, jobCardId }) =>
      actor.mutation(m.hotels.createHotel, {
        jobCardId,
        name: "Taj",
        travelBatchId: elsewhere.travelBatchId,
      }),
  ],
  ...places("ops.updateHotel", ({ actor }, { hotelId }) =>
    actor.mutation(m.hotels.updateHotel, { city: "Dubai", hotelId })
  ),
  [
    "ops.updateHotel: own hotel to another group",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.hotels.updateHotel, {
        hotelId: mine.hotelId,
        travelBatchId: theirs.travelBatchId,
      }),
  ],
  [
    "ops.updateHotel: own hotel to the whole trip",
    WHOLE,
    ({ actor, mine }) =>
      actor.mutation(m.hotels.updateHotel, { hotelId: mine.hotelId, travelBatchId: "" }),
  ],
  [
    "ops.updateHotel: another group's hotel to the own group",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.hotels.updateHotel, {
        hotelId: theirs.hotelId,
        travelBatchId: mine.travelBatchId,
      }),
  ],
  ...places("ops.removeHotel", ({ actor }, { hotelId }) =>
    actor.mutation(m.hotels.removeHotel, { hotelId })
  ),
  [
    "ops.removeManyHotels: own and another group's",
    WHOLE,
    ({ actor, mine, theirs }) =>
      actor.mutation(m.hotels.removeManyHotels, { hotelIds: [mine.hotelId, theirs.hotelId] }),
  ],
];

type ImportRow = Infer<typeof internalPassengerImportRow>;
/** One row of a sheet, committed as the import action commits it. */
async function importRow(w: World, fields: Partial<ImportRow>) {
  const access = await w.actor.query(api.crm.staff.getMyPortalAccess, {});
  if (!access) {
    throw new Error("No access");
  }
  const result = await w.t.mutation(internal.crm.imports.commitPassengerImportRow, {
    access,
    jobCardId: w.jobCardId,
    row: {
      ...traveller,
      id: "Sheet1:2",
      importKey: "key-new",
      sourceRowNumber: 2,
      sourceSheet: "Sheet1",
      ...fields,
    },
  });
  if (!("travellerId" in result)) {
    throw new Error("expected a saved row");
  }
  return result;
}
const flight = {
  airline: "AI",
  dateLabel: "2027-01-01",
  destination: "DXB",
  flightNumber: "AI1",
  id: "s",
  importKey: "s",
  origin: "DEL",
  segmentIndex: 0,
  sourceGroupIndex: 0,
  sourceSheet: "x",
};
const importFlights = (w: World, sourceSheet: string, travelBatchId: string) =>
  w.actor.mutation(api.crm.imports.commitFlightImport, {
    groups: [
      { groupIndex: 0, id: "g", name: "Flights", segments: [flight], sourceSheet, travelBatchId },
    ],
    jobCardId: w.jobCardId,
  });

const IMPORTS: Case[] = [
  ...places(
    "passenger import, new row",
    (w, { travelBatchId }) => importRow(w, { travelBatchId }),
    ROW
  ),
  [
    "passenger import: a group of another Job Card",
    {
      ...never("Travel Batch must belong to the selected Job Card"),
      oneGroup: ROW.oneGroup,
      oneGroupHead: ROW.oneGroup,
    },
    (w) => importRow(w, { travelBatchId: w.elsewhere.travelBatchId }),
  ],
  [
    "passenger import: another group by its reference",
    ROW,
    (w) => importRow(w, { travelBatchReference: "JC / B" }),
  ],
  [
    "passenger import: updates an own traveller",
    ANYONE,
    (w) => importRow(w, { importKey: "key-Traveller A" }),
  ],
  [
    "passenger import: updates another group's traveller",
    ROW,
    (w) => importRow(w, { importKey: "key-Traveller B" }),
  ],
  [
    "passenger import: another group's traveller into the own group",
    ROW,
    (w) => importRow(w, { importKey: "key-Traveller B", travelBatchId: w.mine.travelBatchId }),
  ],
  [
    "passenger import: own traveller into another group",
    ROW,
    (w) => importRow(w, { importKey: "key-Traveller A", travelBatchId: w.theirs.travelBatchId }),
  ],
  [
    "passenger import: another group's traveller by passport",
    ROW,
    (w) => importRow(w, { passportNumberHash: "hash", travelBatchId: w.mine.travelBatchId }),
    async ({ t, theirs }) => {
      await t.run((ctx) =>
        ctx.db.insert("passportDetails", {
          createdAt: NOW,
          createdBy: "someone",
          encryptedPayload: "x",
          passportNumberHash: "hash",
          travellerId: theirs.travellerId,
          updatedAt: NOW,
        })
      );
    },
  ],
  ...(["rooming", "visa", "passport", "traveller"] as const).flatMap((importKind): Case[] => [
    [
      `${importKind} import: updates an own traveller`,
      ANYONE,
      (w) => importRow(w, { importKey: "key-Traveller A", importKind }),
    ],
    [
      `${importKind} import: updates another group's traveller`,
      ROW,
      (w) => importRow(w, { importKey: "key-Traveller B", importKind }),
    ],
  ]),
  ...places("flight import, new itinerary", (w, { travelBatchId }) =>
    importFlights(w, "New", travelBatchId)
  ),
  [
    "flight import: replaces the own itinerary",
    ANYONE,
    (w) => importFlights(w, "A", w.mine.travelBatchId),
  ],
  [
    "flight import: another group's itinerary to the own group",
    WHOLE,
    (w) => importFlights(w, "B", w.mine.travelBatchId),
  ],
  [
    "flight import: the whole trip's itinerary to the own group",
    WHOLE,
    (w) => importFlights(w, "Nobody", w.mine.travelBatchId),
  ],
  [
    "flight import: own itinerary to another group",
    WHOLE,
    (w) => importFlights(w, "A", w.theirs.travelBatchId),
  ],
];

const EDIT_BATCH = "Only assigned SPOCs, collaborators, and heads can";
const JOB_CARD: Case[] = [
  [
    "jobCards.createTravelBatch",
    editors(`${EDIT_BATCH} create Travel Batches`),
    ({ actor, jobCardId }) => actor.mutation(api.crm.jobCards.createTravelBatch, { jobCardId }),
  ],
  [
    "jobCards.updateTravelBatch: the own group",
    editors(`${EDIT_BATCH} update Travel Batches`),
    ({ actor, mine }) =>
      actor.mutation(api.crm.jobCards.updateTravelBatch, {
        destination: "Bali",
        travelBatchId: mine.travelBatchId,
      }),
  ],
  [
    "jobCards.updateTravelBatch: own name on another group",
    editors(`${EDIT_BATCH} update Travel Batches`),
    ({ actor, theirs }) =>
      actor.mutation(api.crm.jobCards.updateTravelBatch, {
        tourManagerName: "oneGroup",
        travelBatchId: theirs.travelBatchId,
      }),
  ],
  [
    "jobCards.update",
    editors("Only assigned SPOCs, collaborators, and heads can edit this Job Card"),
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.jobCards.update, { destination: "Bali", jobCardId }),
  ],
  [
    "jobCards.setAppPilot",
    { ...WHOLE, wholeTrip: NO },
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.jobCards.setAppPilot, { enabled: false, jobCardId }),
  ],
  [
    "jobCards.updateStatus",
    editors("Only assigned Operations SPOC, collaborators, and heads can update status"),
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.jobCards.updateStatus, { jobCardId, status: "On Tour" }),
  ],
  [
    "jobCards.updateChecklist",
    editors("Only assigned SPOCs, collaborators, and heads can update this checklist"),
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.jobCards.updateChecklist, { checklist: [], jobCardId }),
  ],
  [
    "jobCards.createChecklistTask",
    editors("Only assigned SPOCs, collaborators, and heads can add tasks"),
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.jobCards.createChecklistTask, {
        category: "Operations",
        jobCardId,
        title: "Call",
      }),
  ],
  [
    "jobCards.updateChecklistTask",
    editors("Only assigned SPOCs, collaborators, and heads can update this task"),
    ({ actor, taskId }) =>
      actor.mutation(api.crm.jobCards.updateChecklistTask, { completed: true, taskId }),
  ],
  [
    "jobCards.removeChecklistTask",
    editors("Only assigned SPOCs, collaborators, and heads can remove tasks"),
    ({ actor, taskId }) => actor.mutation(api.crm.jobCards.removeChecklistTask, { taskId }),
  ],
  [
    "jobCards.addCollaborator: oneself",
    editors("Only assigned SPOCs and heads can add collaborators"),
    ({ actor, jobCardId, staffId }) =>
      actor.mutation(api.crm.jobCards.addCollaborator, { jobCardId, staffId }),
  ],
  [
    "jobCards.removeCollaborator",
    editors("Only assigned SPOCs and heads can remove collaborators"),
    ({ actor, colleagueId, jobCardId }) =>
      actor.mutation(api.crm.jobCards.removeCollaborator, { jobCardId, staffId: colleagueId }),
  ],
  [
    "jobCards.assignOperationsOwner",
    HEADS,
    ({ actor, colleagueId, jobCardId }) =>
      actor.mutation(api.crm.jobCards.assignOperationsOwner, { jobCardId, staffId: colleagueId }),
  ],
  [
    "jobCards.assignContractingOwner",
    HEADS,
    ({ actor, colleagueId, jobCardId }) =>
      actor.mutation(api.crm.jobCards.assignContractingOwner, { jobCardId, staffId: colleagueId }),
  ],
  [
    "ticketing.assignTicketingOwner",
    HEADS,
    ({ actor, colleagueId, jobCardId }) =>
      actor.mutation(m.tickets.assignTicketingOwner, { jobCardId, staffId: colleagueId }),
  ],
  [
    "jobCards.remove",
    HEADS,
    ({ actor, jobCardId }) => actor.mutation(api.crm.jobCards.remove, { jobCardId }),
  ],
  [
    "ops.createTourManager",
    { ...HEADS, oneGroupHead: "Job Card not found or not assigned to you" },
    ({ actor, jobCardId, theirs }) =>
      actor.mutation(m.hotels.createTourManager, {
        jobCardId,
        name: "oneGroup",
        travelBatchId: theirs.travelBatchId,
      }),
  ],
  [
    "ops.updateTourManager",
    HEADS,
    ({ actor, assignmentId }) =>
      actor.mutation(m.hotels.updateTourManager, {
        status: "Assigned",
        tourManagerId: assignmentId,
      }),
  ],
  [
    "ops.updateTourManager: an unassigned row onto the Job Card",
    { ...HEADS, oneGroupHead: "Job Card not found or not assigned to you" },
    ({ actor, assignmentId, jobCardId }) =>
      actor.mutation(m.hotels.updateTourManager, { jobCardId, tourManagerId: assignmentId }),
    async ({ assignmentId, t }) => {
      await t.run((ctx) =>
        ctx.db.patch("tourManagerAssignments", assignmentId, {
          jobCardId: undefined,
          travelBatchId: undefined,
        })
      );
    },
  ],
  [
    "ops.removeTourManager",
    HEADS,
    ({ actor, assignmentId }) =>
      actor.mutation(m.hotels.removeTourManager, { tourManagerId: assignmentId }),
  ],
  [
    "ops.removeManyTourManagers",
    HEADS,
    ({ actor, assignmentId }) =>
      actor.mutation(m.hotels.removeManyTourManagers, { tourManagerIds: [assignmentId] }),
  ],
];

const stop = (w: World, travelBatchId: string | undefined) => ({
  clientStopId: "stop-00000001",
  day: "2026-12-22",
  jobCardId: w.jobCardId,
  label: "Lunch",
  presentTravellerIds: [],
  startedAt: NOW,
  travelBatchId,
});
const announcement = (w: World, travelBatchId: string | undefined) => ({
  body: "Bus at 9",
  clientAnnouncementId: "note-00000001",
  jobCardId: w.jobCardId,
  recipientTravellerIds: [],
  seenByTravellerIds: [],
  sharedAt: NOW,
  travelBatchId,
});

const PHONE: Case[] = [
  [
    "fieldSync.pushHeadcountStop: the own group",
    FIELD_OWN,
    (w) => w.actor.mutation(api.crm.fieldSync.pushHeadcountStop, stop(w, w.mine.travelBatchId)),
  ],
  [
    "fieldSync.pushHeadcountStop: another group",
    WHOLE,
    (w) => w.actor.mutation(api.crm.fieldSync.pushHeadcountStop, stop(w, w.theirs.travelBatchId)),
  ],
  [
    "fieldSync.recordAnnouncement: the own group",
    FIELD_OWN,
    (w) =>
      w.actor.mutation(api.crm.fieldSync.recordAnnouncement, announcement(w, w.mine.travelBatchId)),
  ],
  [
    "fieldSync.recordAnnouncement: another group",
    WHOLE,
    (w) =>
      w.actor.mutation(
        api.crm.fieldSync.recordAnnouncement,
        announcement(w, w.theirs.travelBatchId)
      ),
  ],
];

/** Passport data needs an office grant: no tour manager writes it here, not even for their group. */
const OFFICE = { ...WHOLE, wholeTrip: NO };
const TRIP = "Job Card not found or not assigned to you";
const wholeTripOnly = { ...WHOLE, oneGroup: TRIP, oneGroupHead: TRIP };
const checklistItem = {
  dueDate: null,
  id: "visa-photo",
  kind: "traveller" as const,
  note: null,
  title: "Bring a visa photo",
};
const addChecklist = async ({ jobCardId, t }: World) => {
  await t.run((ctx) =>
    ctx.db.insert("travellerChecklists", {
      createdAt: NOW,
      createdBy: "someone",
      draft: [checklistItem],
      jobCardId,
      published: [checklistItem],
      revision: 1,
      updatedAt: NOW,
      updatedByName: "someone",
    })
  );
};
const invite = (w: World, { travellerId }: Rows) =>
  w.actor.mutation(api.customerTripInvites.createInvites, {
    channel: "link",
    invites: [{ tokenHash: "a".repeat(64), travellerId }],
    jobCardId: w.jobCardId,
  });

/** These refusals keep their own words. */
const ALREADY_RIGHT: Case[] = [
  ...(["mine", "theirs"] as const).flatMap((group): Case[] => [
    [
      `passport.savePassportMetadata: ${group}`,
      OFFICE,
      async (w) => {
        const storageId = await w.t.run((ctx) => ctx.storage.store(new Blob(["x"])));
        return await w.actor.mutation(internal.crm.passport.savePassportMetadata, {
          createdBy: "someone",
          encryptedPayload: "x",
          fileName: "x.pdf",
          mimeType: "application/pdf",
          storageId,
          travellerId: w[group].travellerId,
        });
      },
    ],
    [
      `passport.deletePassportMetadata: ${group}`,
      OFFICE,
      (w) =>
        w.actor.mutation(internal.crm.passport.deletePassportMetadata, {
          travellerId: w[group].travellerId,
        }),
    ],
  ]),
  [
    "travellerChecklists.saveDraft",
    wholeTripOnly,
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.travellerChecklists.saveDraft, {
        expectedRevision: 0,
        items: [checklistItem],
        jobCardId,
      }),
  ],
  [
    "travellerChecklists.publish",
    wholeTripOnly,
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.travellerChecklists.publish, {
        expectedRevision: 1,
        jobCardId,
        shown: true,
      }),
    addChecklist,
  ],
  [
    "travellerChecklists.setState: the own group",
    wholeTripOnly,
    ({ actor, jobCardId, mine }) =>
      actor.mutation(api.crm.travellerChecklists.setState, {
        itemId: checklistItem.id,
        jobCardId,
        state: "done",
        travellerIds: [mine.travellerId],
      }),
    addChecklist,
  ],
  ["customerTripInvites.createInvites: own group", ANYONE, (w) => invite(w, w.mine)],
  [
    "customerTripInvites.createInvites: another group",
    wholeOr("Traveller not found on this Job Card"),
    (w) => invite(w, w.theirs),
  ],
  [
    "customerTripInvites.revokeTravellerAccess: another group",
    wholeOr("Traveller not found"),
    ({ actor, theirs }) =>
      actor.mutation(api.customerTripInvites.revokeTravellerAccess, {
        travellerId: theirs.travellerId,
      }),
  ],
];

/** A feedback link names no group: whoever opens it writes about the whole trip. */
const FEEDBACK: Case[] = [
  [
    "travelerFeedback.issueRequest",
    WHOLE,
    ({ actor, jobCardId }) =>
      actor.mutation(internal.crm.travelerFeedback.issueRequest, {
        expiresInDays: 14,
        jobCardId,
        publicTripLabel: "Your trip",
        tokenHash: "a".repeat(64),
      }),
  ],
  [
    "travelerFeedback.revokeRequest",
    WHOLE,
    async ({ actor, t }) => {
      const request = await t.run((ctx) => ctx.db.query("travelerFeedbackRequests").first());
      if (!request) {
        throw new Error("No link");
      }
      return await actor.mutation(api.crm.travelerFeedback.revokeRequest, {
        requestId: request._id,
      });
    },
    async ({ jobCardId, t }) => {
      await t.run((ctx) =>
        ctx.db.insert("travelerFeedbackRequests", {
          createdAt: NOW,
          createdBy: "someone",
          expiresAt: NOW + 1000,
          jobCardId,
          publicTripLabel: "Your trip",
          responseCount: 0,
          tokenHash: "a".repeat(64),
        })
      );
    },
  ],
  [
    "travelerFeedback.setAppFeedbackOpen",
    wholeTripOnly,
    ({ actor, jobCardId }) =>
      actor.mutation(api.crm.travelerFeedback.setAppFeedbackOpen, { jobCardId, open: false }),
  ],
];

const PARTS: [string, Case[]][] = [
  ["Travellers", TRAVELLERS],
  ["Visa", VISA],
  ["Tickets", TICKETS],
  ["Seats", SEATS],
  ["PNRs", PNRS],
  ["Hotels", HOTELS],
  ["Imports", IMPORTS],
  ["The Job Card itself", JOB_CARD],
  ["The phone app", PHONE],
  ["Traveller feedback", FEEDBACK],
  ["Already right", ALREADY_RIGHT],
];

describe.each(PARTS)("%s", (_part, cases) => {
  describe.each(cases)("%s", (_name, answers, write, prepare) => {
    // SAFETY: the keys of PEOPLE are exactly the names in Who.
    test.each(Object.keys(PEOPLE) as Who[])("%s", async (who) => {
      const w = await world(who);
      await prepare?.(w);
      const before = await everything(w);
      expect(await outcome(write(w))).toBe(answers[who]);
      if (answers[who] !== "saved") {
        expect(await everything(w)).toEqual(before);
      }
    });
  });
});

describe("What a refusal says", () => {
  test("`seen` changes nothing: right, wrong, or about a row nobody is on", async () => {
    const w = await world("oneGroup");
    const { actor, nobodys, sharedPnrId, theirs } = w;
    const said = await Promise.all(
      ["Hotel B", "A guess"].flatMap((name) => [
        outcome(
          actor.mutation(m.hotels.updateHotel, {
            answersClash: true,
            hotelId: theirs.hotelId,
            name: "Taj",
            seen: { name },
          })
        ),
        outcome(
          actor.mutation(m.hotels.updateHotel, {
            answersClash: true,
            hotelId: nobodys.hotelId,
            name: "Taj",
            seen: { name },
          })
        ),
        outcome(
          actor.mutation(m.tickets.updatePnr, {
            answersClash: true,
            pnrId: sharedPnrId,
            route: "BOM-DXB",
            seen: { route: name },
          })
        ),
      ])
    );
    expect(new Set(said)).toEqual(new Set([NO]));
  });

  test("the scope comes before every other complaint about the row", async () => {
    const { actor, mine, theirs } = await world("oneGroup");
    const said = await Promise.all([
      outcome(
        actor.mutation(m.travellers.update, { fullName: " ", travellerId: theirs.travellerId })
      ),
      // It has a visa record already.
      outcome(actor.mutation(m.visa.create, { travellerId: theirs.travellerId })),
      outcome(
        actor.mutation(m.tickets.updateSeatAllocation, {
          seatAllocationId: theirs.seatAllocationId,
          seatNumber: " ",
        })
      ),
      outcome(actor.mutation(m.tickets.updatePnr, { pnrCode: " ", pnrId: theirs.pnrId })),
      // An id that is nobody's reads the same as another group's traveller.
      outcome(
        actor.mutation(m.tickets.updateTicket, {
          ticketId: mine.ticketId,
          travellerId: mine.ticketId,
        })
      ),
    ]);
    expect(said).toEqual(said.map(() => NO));
  });
});

test("a colleague's empty PNR is not taken over with an own ticket the office made", async () => {
  const { actor, emptyPnrId: pnrId, mine } = await world("oneGroup");
  await actor.mutation(m.tickets.updateTicket, { pnrId, ticketId: mine.ticketId });
  expect(await outcome(actor.mutation(m.tickets.updatePnr, { pnrId, route: "BOM-DXB" }))).toBe(NO);
  expect(await outcome(actor.mutation(m.tickets.removePnr, { pnrId }))).toBe(NO);
});

describe("Guardians", () => {
  test("one of another group who is a minor by now: the same plain refusal", async () => {
    const { actor, mine, t, theirs } = await world("oneGroup");
    await t.run(async (ctx) => {
      await ctx.db.patch("travellers", theirs.travellerId, { isMinor: true });
      await ctx.db.patch("travellers", mine.travellerId, {
        firstGuardianTravellerId: theirs.travellerId,
        isMinor: true,
      });
    });
    expect(
      await outcome(
        actor.mutation(m.travellers.update, {
          guardianTravellerIds: [mine.withoutVisaId],
          travellerId: mine.travellerId,
        })
      )
    ).toBe("This traveller's guardians cannot be changed here. Ask Operations of this trip.");
  });

  test("one in another group stays when the own ones change, with or without `seen`", async () => {
    const { actor, mine, t, theirs } = await world("oneGroup");
    await t.run((ctx) =>
      ctx.db.patch("travellers", mine.travellerId, {
        firstGuardianTravellerId: theirs.travellerId,
        isMinor: true,
      })
    );
    await actor.mutation(m.travellers.update, {
      guardianTravellerIds: [mine.withoutVisaId],
      travellerId: mine.travellerId,
    });
    const minor = await t.run((ctx) => ctx.db.get("travellers", mine.travellerId));
    expect([minor?.firstGuardianTravellerId, minor?.secondGuardianTravellerId]).toEqual([
      mine.withoutVisaId,
      theirs.travellerId,
    ]);
  });

  test("the sweep after an import links and reports only the own group", async () => {
    const { actor, jobCardId, mine, t, theirs } = await world("oneGroup");
    const access = await actor.query(api.crm.staff.getMyPortalAccess, {});
    if (!access) {
      throw new Error("No access");
    }
    const waiting = (name: string) => ({ guardianImportReferences: [{ name }], isMinor: true });
    await t.run(async (ctx) => {
      await ctx.db.patch("travellers", mine.travellerId, waiting("Newcomer A"));
      await ctx.db.patch("travellers", theirs.travellerId, waiting("Newcomer B"));
    });
    const sweep = () =>
      t.mutation(internal.crm.imports.resolveImportedGuardianLinks, { access, jobCardId });
    expect(await sweep()).toEqual({ linked: 1, warnings: [] });
    const read = (id: Id<"travellers">) => t.run((ctx) => ctx.db.get("travellers", id));
    expect((await read(mine.travellerId))?.firstGuardianTravellerId).toBe(mine.withoutVisaId);
    expect(await read(theirs.travellerId)).toMatchObject(waiting("Newcomer B"));

    // Named in the sheet, but in the other group: it stays open, as for a name nobody has.
    await t.run((ctx) =>
      ctx.db.patch("travellers", mine.travellerId, {
        ...waiting("Newcomer B"),
        firstGuardianTravellerId: undefined,
      })
    );
    const { linked, warnings } = await sweep();
    expect(linked).toBe(0);
    expect(warnings.map(({ travellerId }) => travellerId)).toEqual([mine.travellerId]);
  });
});

describe("Imports", () => {
  test("the preview names nobody of another group; a namesake there does not block a new row", async () => {
    const w = await world("oneGroup");
    const access = await w.actor.query(api.crm.staff.getMyPortalAccess, {});
    if (!access) {
      throw new Error("No access");
    }
    const row = (id: string, fullName: string, importKey: string) => ({
      ...traveller,
      fullName,
      id,
      importKey,
      sourceRowNumber: 2,
      sourceSheet: "Sheet1",
      travelBatchId: w.mine.travelBatchId,
    });
    const preview = await w.t.query(internal.crm.imports.previewPassengerImportRows, {
      access,
      jobCardId: w.jobCardId,
      rows: [
        row("own", "Traveller A", "x"),
        row("name", "Traveller B", "y"),
        row("key", "Somebody", "key-Traveller B"),
      ],
    });
    // What the rows change is not what this test is about.
    expect(
      preview.rows.map((shown) => ({
        ...shown,
        changes: undefined,
        check: undefined,
        isUnchanged: undefined,
        saved: undefined,
      }))
    ).toEqual([
      {
        action: "update",
        basis: "name",
        id: "own",
        sameNameTravellerIds: [w.mine.travellerId],
        travellerId: w.mine.travellerId,
        travellerName: "Traveller A",
      },
      ...["name", "key"].map((id) => ({
        action: "create",
        basis: "name",
        id,
        sameNameTravellerIds: [],
        travellerId: null,
        travellerName: "",
      })),
    ]);
    const theirs = await w.t.run((ctx) => ctx.db.get("travellers", w.theirs.travellerId));
    expect(
      await outcome(importRow(w, { fullName: "Traveller B", travelBatchId: w.mine.travelBatchId }))
    ).toBe("saved");
    expect(await w.t.run((ctx) => ctx.db.get("travellers", w.theirs.travellerId))).toEqual(theirs);
  });

  test("blanks are filled only on a PNR one may change; the result says when they are not", async () => {
    const filled = async (who: Who, shared: boolean, own: boolean) => {
      const w = await world(who);
      const id = shared ? w.sharedPnrId : w.mine.pnrId;
      if (own) {
        await madeByOneself(w, id);
      }
      const result = await importRow(w, {
        importKey: "key-Traveller A",
        ticketing: {
          domesticPnr: shared ? "SHARED" : "PNRA",
          domesticTicket: "1",
          domesticVendor: "IndiGo",
        },
      });
      return await w.t.run(async (ctx) => {
        const pnr = await ctx.db.get("pnrs", id);
        return [pnr?.airline, pnr?.issuedSeats, result.rowResults[0]?.message ?? null];
      });
    };
    const left = ["", 1, "The PNR details were left as they were."];
    expect(await filled("oneGroup", true, true)).toEqual(left);
    expect(await filled("oneGroup", false, false)).toEqual(left);
    expect(await filled("oneGroup", false, true)).toEqual(["IndiGo", 1, null]);
    expect(await filled("head", true, false)).toEqual(["IndiGo", 1, null]);
  });
});

describe("Other ways to be on one group", () => {
  test("a tour manager known only by the name on a Travel Batch writes in that group alone", async () => {
    const w = await world("oneGroup");
    await w.t.run(async (ctx) => {
      for (const row of await ctx.db.query("tourManagerAssignments").collect()) {
        await ctx.db.delete("tourManagerAssignments", row._id);
      }
      await ctx.db.patch("jobCards", w.jobCardId, {
        assignedTourManagerStaffIds: [],
        legacyTourManagerNames: undefined,
        tourManagerName: "oneGroup",
      });
      const batch = ctx.db.normalizeId("travelBatches", w.mine.travelBatchId);
      if (batch) {
        await ctx.db.patch("travelBatches", batch, { tourManagerName: "oneGroup" });
      }
    });
    const save = ({ travellerId }: Rows) =>
      outcome(w.actor.mutation(m.travellers.update, { specialRequests: "Aisle", travellerId }));
    expect(await save(w.mine)).toBe("saved");
    expect(await save(w.theirs)).toBe(NO);
    expect(await save(w.nobodys)).toBe(NO);
  });

  test("the group counts at the moment of the write", async () => {
    const w = await world("oneGroup");
    const save = () =>
      outcome(
        w.actor.mutation(m.travellers.update, {
          specialRequests: "Aisle",
          travellerId: w.mine.travellerId,
        })
      );
    expect(await save()).toBe("saved");
    const office = await w.t.run(async (ctx) =>
      ctx.db.normalizeId("travelBatches", w.theirs.travelBatchId)
    );
    await w.t.run((ctx) =>
      ctx.db.patch("travellers", w.mine.travellerId, { travelBatchId: office ?? undefined })
    );
    expect(await save()).toBe(NO);
  });
});

test("the feedback link's button follows the same rule", async () => {
  const ask = async (who: Who) => {
    const { actor, jobCardId } = await world(who);
    return (await actor.query(api.crm.travelerFeedback.getRequestAccess, { jobCardId })).canManage;
  };
  expect(await Promise.all((["oneGroup", "wholeTrip", "head"] as const).map(ask))).toEqual([
    false,
    true,
    true,
  ]);
});

describe("What the phone recorded for a group its tour manager no longer leads", () => {
  /** The person led both groups when they recorded this, and leads group A now. */
  async function afterLosingB(onlyB = false) {
    const w = await world("tourManager");
    const both = [w.mine.travellerId, w.theirs.travellerId];
    await w.t.run(async (ctx) => {
      await ctx.db.insert("fieldHeadcountStops", {
        clientStopId: "stop-00000001",
        createdAt: NOW,
        day: "2026-12-22",
        expectedTravellerIds: onlyB ? [w.theirs.travellerId] : both,
        jobCardId: w.jobCardId,
        label: "Lunch",
        presentTravellerIds: [w.theirs.travellerId],
        recordedByName: "x",
        recordedByStaffId: w.staffId,
        startedAt: NOW,
        travelBatchId:
          (onlyB && ctx.db.normalizeId("travelBatches", w.theirs.travelBatchId)) || undefined,
        updatedAt: NOW,
      });
      await ctx.db.insert("fieldAnnouncements", {
        authorName: "x",
        authorStaffId: w.staffId,
        body: "Bus at 9",
        clientAnnouncementId: "note-00000001",
        createdAt: NOW,
        jobCardId: w.jobCardId,
        recipientTravellerIds: both,
        seenByTravellerIds: [w.theirs.travellerId],
        sharedAt: NOW,
        updatedAt: NOW,
      });
    });
    const rows = () =>
      w.t.run(async (ctx) => ({
        note: await ctx.db.query("fieldAnnouncements").first(),
        stop: await ctx.db.query("fieldHeadcountStops").first(),
      }));
    return { ...w, rows };
  }

  test.each([
    ["no group", () => undefined],
    ["the own group", (w: World) => w.mine.travelBatchId],
  ])(
    "a stop of both groups, pushed with %s: the own count changes, theirs stays",
    async (_name, batch) => {
      const w = await afterLosingB();
      const answer = await w.actor.mutation(api.crm.fieldSync.pushHeadcountStop, {
        ...stop(w, batch(w)),
        presentTravellerIds: [w.mine.travellerId],
      });
      expect(answer).toMatchObject({ applied: true, ignoredTravellerIds: 0 });
      const { stop: saved } = await w.rows();
      expect(new Set(saved?.presentTravellerIds)).toEqual(
        new Set([w.mine.travellerId, w.theirs.travellerId])
      );
      expect(new Set(saved?.expectedTravellerIds)).toEqual(
        new Set([w.mine.travellerId, w.mine.withoutVisaId, w.theirs.travellerId])
      );
      expect(saved?.travelBatchId).toBeUndefined();
      // Pushed again without the own traveller, and with one of theirs: only the own part follows.
      await w.actor.mutation(api.crm.fieldSync.pushHeadcountStop, {
        ...stop(w, batch(w)),
        presentTravellerIds: [w.theirs.withoutVisaId],
      });
      expect((await w.rows()).stop?.presentTravellerIds).toEqual([w.theirs.travellerId]);
    }
  );

  test("a stop of the lost group alone, pushed for the own group, keeps both counts", async () => {
    const w = await afterLosingB(true);
    await w.actor.mutation(api.crm.fieldSync.pushHeadcountStop, {
      ...stop(w, w.mine.travelBatchId),
      presentTravellerIds: [w.mine.travellerId],
    });
    const { stop: saved } = await w.rows();
    expect(saved?.travelBatchId).toBeUndefined();
    expect(new Set(saved?.presentTravellerIds)).toEqual(
      new Set([w.mine.travellerId, w.theirs.travellerId])
    );
  });

  test("a waiting push that still names the lost group is answered, and changes nothing", async () => {
    const w = await afterLosingB();
    const before = await w.rows();
    expect(
      await w.actor.mutation(api.crm.fieldSync.pushHeadcountStop, {
        ...stop(w, w.theirs.travelBatchId),
        presentTravellerIds: [w.theirs.travellerId],
      })
    ).toEqual({ applied: false, id: before.stop?._id, ignoredTravellerIds: 1 });
    expect(
      await w.actor.mutation(api.crm.fieldSync.recordAnnouncement, {
        ...announcement(w, w.theirs.travelBatchId),
        seenByTravellerIds: [w.theirs.travellerId],
      })
    ).toEqual({ applied: false, id: before.note?._id, ignoredTravellerIds: 1 });
    expect(await w.rows()).toEqual(before);
  });

  test("a tick for somebody of the lost group is not set", async () => {
    const w = await afterLosingB();
    await w.t.run(async (ctx) => {
      const note = await ctx.db.query("fieldAnnouncements").first();
      if (note) {
        await ctx.db.patch("fieldAnnouncements", note._id, { seenByTravellerIds: [] });
      }
    });
    expect(
      await w.actor.mutation(api.crm.fieldSync.recordAnnouncement, {
        ...announcement(w, undefined),
        seenByTravellerIds: [w.theirs.travellerId],
      })
    ).toMatchObject({ applied: true, ignoredTravellerIds: 1 });
    expect((await w.rows()).note?.seenByTravellerIds).toEqual([]);
  });

  test("an announcement to both groups: only the own ticks change", async () => {
    const w = await afterLosingB();
    const push = (seenByTravellerIds: string[]) =>
      w.actor.mutation(api.crm.fieldSync.recordAnnouncement, {
        ...announcement(w, undefined),
        seenByTravellerIds,
      });
    expect(await push([w.mine.travellerId])).toMatchObject({ applied: true });
    expect(new Set((await w.rows()).note?.seenByTravellerIds)).toEqual(
      new Set([w.mine.travellerId, w.theirs.travellerId])
    );
    await push([]);
    expect((await w.rows()).note?.seenByTravellerIds).toEqual([w.theirs.travellerId]);
  });
});

describe("The same sheet again", () => {
  const sheetRow = (n: number, name: string) => ({
    ...traveller,
    fullName: `Traveller ${name}`,
    id: `Sheet1:${n}`,
    importKey: `key-Traveller ${name}`,
    importKind: "passenger" as const,
    passport: {},
    sourceRowNumber: n,
    sourceSheet: "Sheet1",
    specialRequests: "From the sheet",
  });
  const importSheet = ({ actor, jobCardId }: World) =>
    actor.action(api.crm.importActions.commitPassengerImport, {
      jobCardId,
      rows: [sheetRow(2, "A"), sheetRow(3, "B")],
    });

  test("a row refused for its group is tried again once it may be saved; a saved row is not", async () => {
    const w = await world("oneGroup");
    const first = await importSheet(w);
    expect(first).toMatchObject({ completed: false, failed: 1, remaining: 1, updated: 1 });
    expect(first.rowResults.map(({ disposition, id }) => [id, disposition])).toEqual([
      ["Sheet1:2", "updated"],
      ["Sheet1:3", "failed"],
    ]);
    // Still one group: refused again, and nothing is saved twice.
    const wishes = (rows: Rows) =>
      w.t.run(async (ctx) => (await ctx.db.get("travellers", rows.travellerId))?.specialRequests);
    await w.t.run((ctx) =>
      ctx.db.patch("travellers", w.mine.travellerId, { specialRequests: "Changed by hand" })
    );
    expect(await importSheet(w)).toMatchObject({ failed: 1, remaining: 1, updated: 1 });
    expect(await wishes(w.mine)).toBe("Changed by hand");
    expect(await wishes(w.theirs)).toBe("Wheelchair");

    await w.t.run((ctx) => ctx.db.patch("jobCards", w.jobCardId, { operationsOwnerId: w.staffId }));
    const last = await importSheet(w);
    expect(last).toMatchObject({ completed: true, failed: 0, remaining: 0, updated: 2 });
    expect(last.rowResults.map(({ disposition, id }) => [id, disposition])).toEqual([
      ["Sheet1:3", "updated"],
    ]);
    expect(await wishes(w.theirs)).toBe("From the sheet");
    expect(await wishes(w.mine)).toBe("Changed by hand");
    const receipt = await w.t.run((ctx) => ctx.db.query("passengerImportOperations").first());
    expect(receipt).toMatchObject({ created: 0, failed: 0, status: "completed", updated: 2 });

    // All saved: the sheet is answered from its receipt.
    await w.t.run((ctx) =>
      ctx.db.patch("travellers", w.theirs.travellerId, { specialRequests: "Changed by hand" })
    );
    expect(await importSheet(w)).toMatchObject({ completed: true, updated: 2 });
    expect(await wishes(w.theirs)).toBe("Changed by hand");
  });

  test("a row that failed for good stays reported, and is not tried again", async () => {
    const w = await world("oneGroup");
    const send = () =>
      w.actor.action(api.crm.importActions.commitPassengerImport, {
        jobCardId: w.jobCardId,
        rows: [{ ...sheetRow(2, "A"), travelBatchReference: "No such group" }, sheetRow(3, "B")],
      });
    await send();
    const { failed, remaining, rowResults } = await send();
    expect({ failed, remaining }).toEqual({ failed: 2, remaining: 1 });
    expect(rowResults.map(({ id, message }) => [id, message])).toEqual([
      [
        "Sheet1:2",
        "Travel Batch not found for No such group. Add it to the Job Card or correct the sheet, then import again.",
      ],
      ["Sheet1:3", ROW.oneGroup],
    ]);
  });

  test("one person's receipt does not answer for another's", async () => {
    const w = await world("oneGroup");
    await importSheet(w);
    // The same rows under somebody else's import leave this person's refused row to try again.
    await w.t.run(async (ctx) => {
      for (const row of await ctx.db.query("crmImportBatches").collect()) {
        expect(row.batchId).toContain(
          String((await ctx.db.query("passengerImportOperations").first())?._id)
        );
      }
    });
  });
});

/** Accounts whose Cement role leaves them only the trips they lead: here one group, or all of it. */
async function accounts(who: "oneGroup" | "wholeTrip") {
  const w = await world(who);
  const ids = await w.t.run(async (ctx) => {
    await ctx.db.patch("staffUsers", w.staffId, {
      roles: ["Tour Manager", "Accounts", "Sales Cement"],
    });
    const expense = (fields: Partial<Doc<"expenseEntries">> = {}) =>
      ctx.db.insert("expenseEntries", {
        amount: 700,
        approvalStatus: "Pending",
        approvalVersion: 1,
        category: "Hotel",
        createdAt: NOW,
        createdBy: "someone",
        jobCardId: w.jobCardId,
        managerApprovedProofDigest: "",
        managerApprovedVersion: 1,
        managerReviewStatus: "Approved",
        paidBy: "Asha",
        proofDigest: "",
        reimbursementStatus: "Not Submitted",
        updatedAt: NOW,
        ...fields,
      });
    const expenseId = await expense();
    return {
      approvalId: await ctx.db.insert("approvalRequests", {
        createdAt: NOW,
        entityId: expenseId,
        entityType: "expense",
        expenseVersion: 1,
        proofDigest: "",
        requestCode: "APR-1",
        requestedBy: "someone",
        status: "Pending",
        summary: "Hotel",
        type: "Expense",
        updatedAt: NOW,
      }),
      expenseId,
      invoiceId: await ctx.db.insert("invoices", {
        balanceAmount: 5,
        createdAt: NOW,
        createdBy: "someone",
        expectedAmount: 5,
        invoiceNumber: "I-1",
        jobCardId: w.jobCardId,
        receivedAmount: 0,
        status: "Generated",
        updatedAt: NOW,
      }),
    };
  });
  return { ...w, ...ids };
}
type Accounts = Awaited<ReturnType<typeof accounts>>;

describe("Money of the trip names no group", () => {
  const f = api.crm.finance;
  const writes: [string, (a: Accounts) => Saved][] = [
    [
      "finance.createInvoice",
      ({ actor, jobCardId }) =>
        actor.mutation(f.createInvoice, { expectedAmount: 5, invoiceNumber: "I-2", jobCardId }),
    ],
    [
      "finance.updateInvoice",
      ({ actor, invoiceId }) => actor.mutation(f.updateInvoice, { expectedAmount: 6, invoiceId }),
    ],
    [
      "finance.removeInvoice",
      ({ actor, invoiceId }) => actor.mutation(f.removeInvoice, { invoiceId }),
    ],
    [
      "finance.decideExpenseFinance",
      ({ actor, expenseId }) =>
        actor.mutation(f.decideExpenseFinance, { expenseId, status: "Approved" }),
    ],
    [
      "finance.decideExpenseFinance, paid back at once",
      ({ actor, expenseId }) =>
        actor.mutation(f.decideExpenseFinance, {
          expenseId,
          reimbursementStatus: "Reimbursed",
          status: "Approved",
        }),
    ],
    [
      "approvals.decide",
      ({ actor, approvalId }) =>
        actor.mutation(api.crm.approvals.decide, { approvalId, status: "Approved" }),
    ],
  ];
  test.each(writes)(
    "%s: refused with one group, saved with the whole trip",
    async (_name, write) => {
      const one = await accounts("oneGroup");
      expect(await outcome(write(one))).toBe(NO);
      const { approval, expense, invoices } = await one.t.run(async (ctx) => ({
        approval: await ctx.db.get("approvalRequests", one.approvalId),
        expense: await ctx.db.get("expenseEntries", one.expenseId),
        invoices: await ctx.db.query("invoices").collect(),
      }));
      expect([approval?.status, expense?.approvalStatus]).toEqual(["Pending", "Pending"]);
      expect(invoices.map(({ expectedAmount }) => expectedAmount)).toEqual([5]);
      expect(await outcome(write(await accounts("wholeTrip")))).toBe("saved");
    }
  );

  test.each([
    ["oneGroup", false],
    ["wholeTrip", true],
  ] as const)("the Finance decision is offered as it is accepted: %s", async (who, offered) => {
    const { actor, expenseId } = await accounts(who);
    expect(await actor.query(f.getExpenseListRow, { expenseId })).toMatchObject({
      canApproveFinance: offered,
    });
  });

  test.each([
    ["oneGroup", false],
    ["wholeTrip", true],
  ] as const)("that it was paid back is offered as it is accepted: %s", async (who, offered) => {
    const { actor, expenseId, t } = await accounts(who);
    await t.run((ctx) => ctx.db.patch("expenseEntries", expenseId, { approvalStatus: "Approved" }));
    const row = await actor.query(f.getExpenseListRow, { expenseId });
    expect(row?.canSetPaidBack).toBe(offered);
    expect(await outcome(actor.mutation(f.setExpensePaidBack, { expenseId, paidBack: true }))).toBe(
      offered ? "saved" : NO
    );
  });

  test("who may manage every expense decides on the trip's, also with one group", async () => {
    for (const [, write] of writes.slice(3)) {
      const a = await accounts("oneGroup");
      await a.t.run((ctx) =>
        ctx.db.patch("staffUsers", a.staffId, {
          roles: ["Tour Manager", "Finance", "Sales Cement"],
        })
      );
      expect(await outcome(write(a))).toBe("saved");
    }
  });

  test("one's own expense on the trip is saved, changed and deleted as before", async () => {
    const { actor, jobCardId } = await accounts("oneGroup");
    const { id: expenseId } = await actor.mutation(f.createExpense, {
      amount: 5,
      category: "Taxi",
      jobCardId,
      paidBy: "Me",
    });
    await actor.mutation(f.updateExpense, { amount: 6, expenseId });
    await actor.mutation(f.removeExpense, { expenseId });
  });
});

describe("Files of the Job Card", () => {
  const files = async (who: "oneGroup" | "wholeTrip") => {
    const w = await accounts(who);
    const access = await w.actor.query(api.crm.staff.getMyPortalAccess, {});
    const authUserId = access?.authUserId ?? "";
    const add = async (teamArea: "accounts" | "tourManager") => {
      const storageId = await w.t.run((ctx) => ctx.storage.store(new Blob([teamArea])));
      return await w.t.mutation(internal.crm.commercialFiles.createFile, {
        accessAuthUserId: authUserId,
        accessEmail: "x@example.invalid",
        accessName: who,
        accessPermissions: access?.permissions ?? [],
        accessRoles: access?.roles ?? [],
        accessStaffId: w.staffId,
        category: "workingFile",
        createdBy: authUserId,
        fileName: "plan.pdf",
        fileSize: 1,
        mimeType: "application/pdf",
        sourceId: w.jobCardId,
        sourceType: "jobCard",
        storageId,
        teamArea,
        uploaderTeam: "x",
      });
    };
    const colleagues = (teamArea: "accounts" | "tourManager") =>
      w.t.run(async (ctx) =>
        ctx.db.insert("commercialFiles", {
          category: "workingFile",
          createdAt: NOW,
          createdBy: "someone",
          fileName: "theirs.pdf",
          fileSize: 1,
          jobCardId: w.jobCardId,
          lifecycle: "active",
          mimeType: "application/pdf",
          sourceCode: "JC-1",
          sourceId: w.jobCardId,
          sourceLabel: "Job Card JC-1",
          sourceType: "jobCard",
          storageId: await ctx.storage.store(new Blob(["theirs"])),
          teamArea,
          updatedAt: NOW,
          uploaderTeam: "x",
        })
      );
    const change = async (fileId: string) => [
      await outcome(w.actor.mutation(api.crm.commercialFiles.updateNote, { fileId, note: "x" })),
      await outcome(w.actor.mutation(api.crm.commercialFiles.deleteFile, { fileId })),
      await outcome(w.actor.mutation(api.crm.commercialFiles.restoreFile, { fileId })),
    ];
    const list = () =>
      w.actor.query(api.crm.commercialFiles.listForEntryPoint, {
        entityId: w.jobCardId,
        entryPoint: "jobCard",
      });
    return { add, change, colleagues, list, t: w.t };
  };
  const yes = ["saved", "saved", "saved"];

  test("one group: adds to the Tour Manager area and changes only what one added", async () => {
    const { add, change, colleagues, list, t } = await files("oneGroup");
    expect(await outcome(add("accounts"))).toBe(NO);
    const { id } = await add("tourManager");
    expect(await change(id)).toEqual(yes);
    const theirs = await colleagues("tourManager");
    expect((await change(theirs)).slice(0, 2)).toEqual([NO, NO]);
    expect((await change(await colleagues("accounts"))).slice(0, 2)).toEqual([NO, NO]);
    const { items, writableSources } = await list();
    expect(writableSources.map(({ teamAreas }) => teamAreas)).toEqual([["tourManager"]]);
    expect(items.filter(({ canDelete }) => canDelete).map((item) => item.id)).toEqual([id]);
    await t.run((ctx) => ctx.db.patch("commercialFiles", theirs, { lifecycle: "deleted" }));
    expect((await change(theirs))[2]).toBe(NO);
  });

  test("the whole trip: as before", async () => {
    const { add, change, colleagues, list } = await files("wholeTrip");
    expect(await change((await add("accounts")).id)).toEqual(yes);
    expect(await change(await colleagues("tourManager"))).toEqual(yes);
    expect(await change(await colleagues("accounts"))).toEqual(yes);
    expect((await list()).writableSources.map(({ teamAreas }) => teamAreas)).toEqual([
      ["accounts", "tourManager"],
    ]);
  });
});

test("the app pilot's switch is shown to who may use it", async () => {
  const ask = async (who: Who) => {
    const { actor, jobCardId } = await world(who);
    return (await actor.query(api.crm.jobCards.getAppPilot, { jobCardId }))?.canManage;
  };
  expect(await Promise.all((["oneGroupHead", "head", "owner"] as const).map(ask))).toEqual([
    false,
    true,
    true,
  ]);
});
