import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";

const PREVIEW = "crm/importActions:previewPassengerImport";
const COMMIT = "crm/importActions:commitPassengerImport";
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const calls = [];
let previewAnswer = () => ({ roomSummary: {}, rows: [] });
let commitAnswer = (args) => ({
  accepted: args.rows.length,
  batches: [],
  completed: true,
  created: args.rows.length,
  failed: 0,
  guardianLinks: { linked: 0, warnings: [] },
  operationId: "operation-1",
  processed: args.rows.length,
  remaining: 0,
  roomSummary: {},
  rowResults: [],
  total: args.rows.length,
  updated: 0,
});

mock.module("convex/react", () => {
  const send = (reference) => (args) => {
    const name = getFunctionName(reference);
    calls.push({ args, name });
    if (name === PREVIEW) {
      return previewAnswer(args);
    }
    if (name === COMMIT) {
      return commitAnswer(args);
    }
    return {};
  };
  return {
    useAction: (reference) => send(reference),
    useConvex: () => ({}),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: (reference) => send(reference),
    usePaginatedQuery: () => ({ loadMore: () => undefined, results: [], status: "Exhausted" }),
    useQuery: () => undefined,
  };
});

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/passports",
});

let createRoot;
let usePortalWorkspaceMutations;
let unmount;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of ["document", "HTMLElement", "Element", "Node", "Event"]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  ({ createRoot } = await import("react-dom/client"));
  ({ usePortalWorkspaceMutations } = await import("./usePortalWorkspaceMutations"));
});

beforeEach(() => {
  calls.length = 0;
});

afterEach(async () => {
  await unmount?.();
  unmount = undefined;
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

const rowsOf = (count) =>
  Array.from({ length: count }, (_, index) => ({
    fullName: `Guest ${index}`,
    id: `row-${index}`,
    importKind: "passport",
    passport: { number: index === 0 || index === count - 1 || index === 7 ? "X0000001" : "" },
  }));

async function openHook() {
  let workspace;
  function Page() {
    workspace = usePortalWorkspaceMutations();
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Page />));
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return workspace;
}

describe("The workspace mutation hook's passenger import batching", () => {
  test("Previews each 50-row batch with the other rows' passport numbers and combines the rows", async () => {
    const workspace = await openHook();
    const rows = rowsOf(51);
    previewAnswer = (args) => ({
      roomSummary: { Twin: args.rows.length },
      rows: args.rows.map((row) => {
        const refused = row.id === "row-7" || row.id === "row-50";
        const previewed = {
          action: refused ? "refuse" : "create",
          id: row.id,
          travellerId: null,
          travellerName: row.fullName,
        };
        if (refused) {
          previewed.message = "Two or more guests have this name.";
        }
        return previewed;
      }),
    });

    const result = await workspace.previewPassengerImport({
      jobCardId: "jobCards_1",
      rows,
    });
    const previewCalls = calls.filter(({ name }) => name === PREVIEW);
    expect(previewCalls.map(({ args }) => args.rows.length)).toEqual([50, 1]);
    expect(previewCalls.map(({ args }) => args.otherPassportNumbers)).toEqual([
      ["X0000001"],
      ["X0000001"],
    ]);
    expect(previewCalls.map(({ args }) => args.sourceDigest)).toEqual([
      expect.stringMatching(DIGEST_PATTERN),
      expect.stringMatching(DIGEST_PATTERN),
    ]);
    expect(previewCalls[0].args.sourceDigest).toBe(previewCalls[1].args.sourceDigest);
    expect(result.roomSummary).toEqual({ Twin: 51 });
    expect(result.rows).toHaveLength(51);
    expect(
      result.rows.filter((row) => row.action === "refuse").map(({ id, message }) => [id, message])
    ).toEqual([
      ["row-7", "Two or more guests have this name."],
      ["row-50", "Two or more guests have this name."],
    ]);
  });

  test("Commits each batch with its own manifest and numbers, without client refusal text", async () => {
    const workspace = await openHook();
    const rows = rowsOf(51);
    commitAnswer = (args) => ({
      accepted: args.rows.length,
      batches: [
        {
          batchId: `batch-${args.operation?.batchIndex}`,
          errors: [],
          status: "completed",
        },
      ],
      completed: true,
      created: args.rows.length,
      failed: 0,
      guardianLinks: { linked: 0, warnings: [] },
      operationId: "operation-1",
      processed: args.rows.length,
      remaining: 0,
      roomSummary: { Twin: args.rows.length },
      rowResults: args.rows.map((row) => ({
        disposition: "created",
        fullName: row.fullName,
        id: row.id,
      })),
      total: args.rows.length,
      updated: 0,
    });
    const progress = [];

    const result = await workspace.commitPassengerImport(
      { jobCardId: "jobCards_1", rows },
      ({ batchTotal, completedBatches }) => {
        progress.push({ batchTotal, completedBatches });
      }
    );
    const commitCalls = calls.filter(({ name }) => name === COMMIT);
    expect(commitCalls.map(({ args }) => args.rows.length)).toEqual([50, 1]);
    expect(commitCalls.map(({ args }) => "refusedRows" in args)).toEqual([false, false]);
    expect(commitCalls.map(({ args }) => args.otherPassportNumbers)).toEqual([
      ["X0000001"],
      ["X0000001"],
    ]);
    expect(commitCalls.map(({ args }) => args.operation)).toEqual([
      {
        batchIndex: 0,
        batchTotal: 2,
        complete: false,
        importKinds: ["passport"],
        sourceDigest: expect.stringMatching(DIGEST_PATTERN),
        total: 51,
        // One press of the button, which every batch of it names.
        uploadId: expect.any(String),
      },
      {
        batchIndex: 1,
        batchTotal: 2,
        complete: true,
        importKinds: ["passport"],
        sourceDigest: expect.stringMatching(DIGEST_PATTERN),
        total: 51,
        // One press of the button, which every batch of it names.
        uploadId: expect.any(String),
      },
    ]);
    expect(commitCalls[0].args.operation.sourceDigest).toBe(
      commitCalls[1].args.operation.sourceDigest
    );
    expect(commitCalls.flatMap(({ args }) => args.rows)).toEqual(rows);
    expect(progress).toEqual([
      { batchTotal: 2, completedBatches: 1 },
      { batchTotal: 2, completedBatches: 2 },
    ]);
    expect(result).toMatchObject({ completed: true, created: 51, total: 51 });
  });

  test("Sends one batch whole when the sheet fits, without client refusal text", async () => {
    const workspace = await openHook();
    const rows = rowsOf(2);
    const progress = [];

    await workspace.commitPassengerImport({ jobCardId: "jobCards_1", rows }, (step) => {
      progress.push(step);
    });
    const commitCalls = calls.filter(({ name }) => name === COMMIT);
    expect(commitCalls).toHaveLength(1);
    expect(commitCalls[0].args).toMatchObject({
      operation: {
        batchIndex: 0,
        batchTotal: 1,
        complete: true,
        total: 2,
      },
      rows,
    });
    expect(commitCalls[0].args).not.toHaveProperty("refusedRows");
    expect(progress).toEqual([{ batchTotal: 1, completedBatches: 1 }]);
  });

  test("Carries same-name mates and whole-sheet PNR seats across batches", async () => {
    const workspace = await openHook();
    const rows = Array.from({ length: 51 }, (_, index) => ({
      fullName: index === 0 || index === 50 ? "Kumar Amit" : `Guest ${index}`,
      id: `row-${index}`,
      importKey: index === 0 || index === 50 ? "kumar-amit||" : `guest-${index}||`,
      importKind: "passport",
      passport: { number: "" },
      ticketing: { internationalPnr: "GRP51" },
    }));
    previewAnswer = (args) => ({
      roomSummary: {},
      rows: args.rows.map((row) => ({
        action: "create",
        id: row.id,
        travellerId: null,
        travellerName: row.fullName,
      })),
    });
    commitAnswer = (args) => ({
      accepted: args.rows.length,
      batches: [],
      completed: true,
      created: args.rows.length,
      failed: 0,
      guardianLinks: { linked: 0, warnings: [] },
      operationId: "operation-1",
      processed: args.rows.length,
      remaining: 0,
      roomSummary: {},
      rowResults: [],
      total: args.rows.length,
      updated: 0,
    });

    await workspace.previewPassengerImport({ jobCardId: "jobCards_1", rows });
    await workspace.commitPassengerImport({ jobCardId: "jobCards_1", rows });
    const previewCalls = calls.filter(({ name }) => name === PREVIEW);
    const commitCalls = calls.filter(({ name }) => name === COMMIT);
    expect(previewCalls.map(({ args }) => args.otherRows.length)).toEqual([1, 1]);
    expect(commitCalls.map(({ args }) => args.otherRows.length)).toEqual([1, 1]);
    expect(previewCalls[0].args.otherRows[0]).toMatchObject({
      fullName: "Kumar Amit",
      isEarlier: false,
    });
    expect(commitCalls[1].args.otherRows[0]).toMatchObject({
      fullName: "Kumar Amit",
      isEarlier: true,
    });
    expect(commitCalls.map(({ args }) => args.initialPnrSeats)).toEqual([
      [{ pnrCode: "GRP51", seatCount: 51 }],
      [{ pnrCode: "GRP51", seatCount: 51 }],
    ]);
    expect(previewCalls.map(({ args }) => args.sourceDigest)).toEqual([
      expect.stringMatching(DIGEST_PATTERN),
      expect.stringMatching(DIGEST_PATTERN),
    ]);
    expect(commitCalls[0].args.operation.sourceDigest).toBe(
      commitCalls[1].args.operation.sourceDigest
    );
  });
});
