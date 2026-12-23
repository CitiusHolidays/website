import { expect, test } from "bun:test";
import { file, Glob } from "bun";

/** Every write that can change a row of Due soon, or who sees it. */
const DUE_SOON_WRITES = [
  "finance.createInvoice",
  "finance.removeInvoice",
  "finance.updateInvoice",
  "inboundQueryIntents.convertToQuery",
  "jobCards.addCollaborator",
  "jobCards.assignContractingOwner",
  "jobCards.assignOperationsOwner",
  "jobCards.createFromQuery",
  "jobCards.createTravelBatch",
  "jobCards.remove",
  "jobCards.removeCollaborator",
  "jobCards.update",
  "jobCards.updateStatus",
  "jobCards.updateTravelBatch",
  "ops.createTourManager",
  "ops.removeManyTourManagers",
  "ops.removeTourManager",
  "ops.updateTourManager",
  "queries.applySalesDecision",
  "queries.assignContracting",
  "queries.assignJobCardCreator",
  "queries.assignQueryTeams",
  "queries.assignQueryTicketing",
  "queries.create",
  "queries.moveSalesPipelineStage",
  "queries.remove",
  "queries.update",
  "ticketing.assignTicketingOwner",
];
const USES = /\b(use\w*Mutation)\(\s*api\.crm\.([\w.]+)\s*\)/g;

test("Every page saves these through useDueSoonMutation, or Due soon would keep the old row", async () => {
  const paths = await Array.fromAsync(
    new Glob("src/components/portal/**/*.{js,jsx,ts,tsx}").scan()
  );
  const sources = await Promise.all(paths.map((path) => file(path).text()));
  const uses = sources.flatMap((source, index) =>
    [...source.matchAll(USES)].map(([, hook, name]) => ({ hook, name, path: paths[index] }))
  );
  const marked = uses.filter(({ hook }) => hook === "useDueSoonMutation");
  expect([...new Set(marked.map(({ name }) => name))].sort()).toEqual(DUE_SOON_WRITES);
  expect(
    uses.filter(({ hook, name }) => hook === "useMutation" && DUE_SOON_WRITES.includes(name))
  ).toEqual([]);
});
