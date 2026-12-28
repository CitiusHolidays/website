import type { Id } from "@convex/_generated/dataModel";
import type { MutationCtx } from "@convex/_generated/server";
import { ALL_ROLES } from "@convex/crm/lib/rolePolicy";
import { expect } from "vitest";
import { openOffice } from "./flowOffice";
import { defineFlow, onFlowSuiteFinished } from "./flowRuntime";

const ORDERS = ["Q-1", "Q-2", "Q-3"];

/** A Query the client said yes to, with the offer that a Job Card needs. */
async function confirmOrder({ db }: MutationCtx, ownerId: Id<"staffUsers">, code: string) {
  const filed = { createdAt: 1, createdBy: "flow", updatedAt: 1 };
  const queryId = await db.insert("queries", {
    ...filed,
    clientName: `Client ${code}`,
    contractingOwnerId: ownerId,
    contractingOwnerName: "Owner",
    contractingStatus: "Order Confirmed",
    paxCount: 10,
    queryCode: code,
    queryType: "MICE",
    salesStatus: "Order Confirmed",
    travelType: "Domestic Travel",
  });
  const proposalId = await db.insert("proposals", {
    ...filed,
    clientName: `Client ${code}`,
    itinerarySummary: "Goa",
    preparedBy: "flow",
    proposalCode: `P-${code}`,
    queryId,
    sellingPrice: 80_000,
    status: "Sent",
  });
  const confirmedOfferId = await db.insert("confirmedOffers", {
    ...filed,
    airfarePerPax: 20_000,
    confirmedPax: 10,
    landCostPerPax: 45_000,
    profitPerPax: 12_000,
    proposalId,
    queryId,
    sellingPricePerPax: 80_000,
    travelStartDate: "2026-11-02",
    visaCostPerPax: 3000,
  });
  await db.patch("queries", queryId, { confirmedOfferId });
  return queryId;
}

let flows = 0;
let steps = 0;
const start = performance.now();
onFlowSuiteFinished(() => {
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  process.stdout.write(`${flows} flows, ${steps} steps on the real screens in ${seconds} s\n`);
});

// Everyone the notices can reach has a role, and one person can be told several things at once.
for (const role of ALL_ROLES) {
  defineFlow(`Accounts opens three Job Cards in a row for Queries owned by ${role}`, async () => {
    const office = openOffice();
    try {
      await office.hire("accounts", ["Accounts"]);
      const ownerId = await office.hire("owner", [role]);
      await office.file((ctx) =>
        Promise.all(ORDERS.map((code) => confirmOrder(ctx, ownerId, code)))
      );
      const page = await office.workAs(
        "accounts",
        "accounts-job-cards",
        "/portal/accounts/job-cards"
      );
      await page.frame("ready");
      for (const code of ORDERS) {
        // biome-ignore lint/performance/noAwaitInLoops: One person opens them one after another.
        await page.press("Open JC", code);
        await page.fill("Room Count", "5");
        await page.press("Save");
        await page.formCloses();
      }
      await page.frame("done");
      const jobCards = await office.file(({ db }) => db.query("jobCards").collect());
      expect(jobCards.map(({ roomCount }) => roomCount)).toEqual([5, 5, 5]);
    } finally {
      flows += 1;
      steps += office.close();
    }
  });
}
