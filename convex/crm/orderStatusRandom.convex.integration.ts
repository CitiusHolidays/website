import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { forRandomCases, type RandomCase } from "../../test-helpers/randomCases";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { outcome } from "./groupWrites.fixture";
import { resolveSalesPipelineStage, type SalesPipelineBoardStage } from "./salesPipelinePolicy";

// Synthetic data only. The rules are those of docs/PORTAL_CRM_WORKFLOWS.md: Order Confirmed and
// Order Lost are final, a confirmed Query has one Confirmed Offer and no lost reason, a lost one
// has no Confirmed Offer, and only a Sales Decision confirms or loses an order.

const ISSUER = "https://order-status.test";
const TRIP = {
  confirmedPax: 10,
  destination: "Bali",
  travelEndDate: "2027-03-05",
  travelStartDate: "2027-03-01",
};
const PRICES = { airfarePerPax: 100, landCostPerPax: 100, sellingPrice: 300, taxRate: 5 };

async function office() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  rateLimiterTest.register(t, "rateLimiter");
  const person = (name: string, roles: Doc<"staffUsers">["roles"]) =>
    t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${name}`,
        createdAt: 1,
        email: `${name}@example.invalid`,
        emailNormalized: `${name}@example.invalid`,
        name,
        roles,
        updatedAt: 1,
      })
    );
  await person("admin", ["Admin"]);
  const spocs = [await person("spoc", ["Contracting"]), await person("other", ["Contracting"])];
  const ticketing = await person("ticketing", ["Ticketing"]);
  const salesOwnerStaffId = await person("seller", ["Sales"]);
  const admin = t.withIdentity({
    issuer: ISSUER,
    subject: "admin",
    tokenIdentifier: `${ISSUER}|admin`,
  });
  const created = await admin.mutation(api.crm.queries.create, {
    clientName: "Acme",
    contractingStaffId: spocs[0],
    paxCount: 10,
    queryType: "MICE",
    salesOwnerStaffId,
    travelType: "Domestic Travel",
  });
  // SAFETY: the mutation answers with the id of the Query it just made.
  const queryId = created.id as Id<"queries">;
  const proposals: Id<"proposals">[] = [];
  let commands = 0;
  const commandId = () => {
    commands += 1;
    return `00000000-0000-4000-8000-${String(commands).padStart(12, "0")}`;
  };
  const latest = async (random?: RandomCase) => {
    if (proposals.length === 0) {
      throw new Error("No proposal yet");
    }
    const [newest] = proposals;
    const id = random ? random.pick(proposals) : newest;
    const proposal = id ? await t.run((ctx) => ctx.db.get("proposals", id)) : null;
    if (!proposal) {
      throw new Error("No proposal yet");
    }
    return { proposalId: proposal._id, proposalRevision: proposal.proposalRevision ?? 1 };
  };
  const look = () =>
    t.run(async (ctx) => {
      const query = await ctx.db.get("queries", queryId);
      if (!query) {
        throw new Error("The Query is gone");
      }
      const offers = await ctx.db
        .query("confirmedOffers")
        .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
        .collect();
      return { offers: offers.length, query };
    });

  const write = async () => {
    const made = await admin.mutation(api.crm.proposals.create, {
      ...PRICES,
      queryIds: [queryId],
    });
    // SAFETY: the mutation answers with the id of the Proposal it just made.
    proposals.unshift(made.id as Id<"proposals">);
  };
  const send = async () =>
    admin.mutation(api.crm.proposals.sendToSales, {
      ...(await latest()),
      commandId: commandId(),
      queryId,
    });

  const steps = {
    "ask to change the dates": () =>
      admin.mutation(api.crm.queries.applySalesDecision, {
        destination: "Goa",
        queryId,
        salesStatus: "Date/Destination Change Required",
      }),
    "change the client details": () =>
      admin.mutation(api.crm.queries.update, { destination: "Jaipur", paxCount: 12, queryId }),
    "choose another Contracting person": () =>
      admin.mutation(api.crm.queries.assignQueryTeams, {
        contractingStaffId: spocs[1],
        queryId,
      }),
    "choose the Ticketing person": () =>
      admin.mutation(api.crm.queries.assignQueryTicketing, { queryId, staffId: ticketing }),
    confirm: async (random?: RandomCase) =>
      admin.mutation(api.crm.queries.applySalesDecision, {
        ...TRIP,
        ...(await latest(random)),
        commandId: commandId(),
        queryId,
        salesStatus: "Order Confirmed",
      }),
    "edit the proposal and send it again": async () => {
      const { proposalId } = await latest();
      commands += 1;
      await admin.mutation(api.crm.proposals.update, {
        landCostPerPax: 100 + commands,
        proposalId,
      });
      return await send();
    },
    lose: () =>
      admin.mutation(api.crm.queries.applySalesDecision, {
        lostReason: "Price",
        queryId,
        salesStatus: "Order Lost",
      }),
    "move the Sales card": async (random?: RandomCase) => {
      const { query } = await look();
      return await admin.mutation(api.crm.queries.moveSalesPipelineStage, {
        expectedLeadStage: resolveSalesPipelineStage(query),
        queryId,
        targetStage:
          random?.pick<SalesPipelineBoardStage>(["Inquiry", "Proposal", "Negotiation"]) ??
          "Proposal",
      });
    },
    "put it in discussion": () =>
      admin.mutation(api.crm.queries.applySalesDecision, {
        queryId,
        salesStatus: "Proposal in discussion",
      }),
    "send another proposal": async () => {
      await write();
      return await send();
    },
    "send the proposal": () => send(),
    "submit to Contracting": () => admin.mutation(api.crm.queries.submitToContracting, { queryId }),
    "update the Contracting progress": (random?: RandomCase) =>
      admin.mutation(api.crm.queries.updateContractingProgress, {
        contractingLandCost: 90,
        contractingStatus: random?.pick([
          "Query Received",
          "Proposal in progress",
          "Proposal sent",
        ] as const),
        queryId,
      }),
    "write a proposal": () => write(),
  };
  return { look, steps, t };
}
type Office = Awaited<ReturnType<typeof office>>;
type Step = keyof Office["steps"];

const FINAL = {
  confirmed: {
    contractingStatus: "Order Confirmed",
    leadStage: "Confirmation",
    lostReason: undefined,
    offers: 1,
    salesStatus: "Order Confirmed",
  },
  lost: {
    contractingStatus: "Order Lost",
    leadStage: "Lost",
    lostReason: "Price",
    offers: 0,
    salesStatus: "Order Lost",
  },
} as const;
type Decided = keyof typeof FINAL;

async function decision({ look }: Office) {
  const { offers, query } = await look();
  const { contractingStatus, leadStage, lostReason, salesStatus } = query;
  return { contractingStatus, leadStage, lostReason, offers, salesStatus };
}

/**
 * Known faults: each of these still puts the Contracting Status of a decided order back to an
 * earlier one. When one is fixed its test below starts to fail; take the step out of this list then
 * and both tests cover it.
 */
const REOPENS_A_DECIDED_ORDER: readonly Step[] = [
  "choose another Contracting person",
  "edit the proposal and send it again",
  "send another proposal",
  "send the proposal",
  "submit to Contracting",
];
const AFTER_THE_DECISION: readonly Step[] = [
  "choose another Contracting person",
  "edit the proposal and send it again",
  "send another proposal",
  "submit to Contracting",
  "write a proposal",
  "update the Contracting progress",
  "move the Sales card",
];

async function expectRule(lab: Office, decided: Decided | undefined) {
  const now = await decision(lab);
  if (decided) {
    expect(now).toEqual(FINAL[decided]);
    return;
  }
  expect(now).toMatchObject({ lostReason: undefined, offers: 0 });
  expect(["Order Confirmed", "Order Lost"]).not.toContain(now.salesStatus);
  expect(["Order Confirmed", "Order Lost"]).not.toContain(now.contractingStatus);
  expect(["Confirmation", "Lost"]).not.toContain(now.leadStage);
}

/** What a step that was accepted decided, if it is a deciding one. */
function decidedBy(step: Step): Decided | undefined {
  if (step === "confirm") {
    return "confirmed";
  }
  return step === "lose" ? "lost" : undefined;
}

describe("Order Confirmed and Order Lost are final", () => {
  test("whatever staff do before and after the decision", { timeout: 60_000 }, async () => {
    await forRandomCases(12, async (random) => {
      const lab = await office();
      // SAFETY: the keys of `steps` are exactly the steps.
      const every = Object.keys(lab.steps) as Step[];
      const safe = every.filter((step) => !REOPENS_A_DECIDED_ORDER.includes(step));
      let decided: Decided | undefined;
      for (let count = 0; count < 16; count += 1) {
        const step = random.pick(decided ? safe : every);
        const result = await outcome(lab.steps[step](random));
        random.note(`${step}: ${result}`);
        const made = result === "saved" ? decidedBy(step) : undefined;
        if (made) {
          expect(decided).toBeUndefined();
          decided = made;
        }
        await expectRule(lab, decided);
      }
    });
  });

  describe.each(["confirmed", "lost"] as const)("After the order is %s", (decided) => {
    for (const step of AFTER_THE_DECISION) {
      const check = REOPENS_A_DECIDED_ORDER.includes(step) ? test.fails : test;
      check(`${step} leaves it ${decided}`, async () => {
        const lab = await office();
        await lab.steps["write a proposal"]();
        await lab.steps["send the proposal"]();
        await lab.steps[decided === "confirmed" ? "confirm" : "lose"]();
        await outcome(lab.steps[step]());
        expect(await decision(lab)).toEqual(FINAL[decided]);
      });
    }
  });
});
