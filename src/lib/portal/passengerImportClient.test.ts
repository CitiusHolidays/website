import { describe, expect, test } from "bun:test";
import {
  chunkPassengerImportRows,
  combinePassengerImportBatchResults,
  digestPassengerImportSource,
  otherPassportNumbersOf,
  passengerImportCommitRequests,
  passengerImportPreviewRequests,
  runPassengerImportBatchSequence,
} from "./passengerImportClient";

const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

describe("Passenger import client batching", () => {
  test("Keeps every row while bounding each request", () => {
    const rows = Array.from({ length: 123 }, (_, index) => ({ id: `row-${index}` }));
    const batches = chunkPassengerImportRows(rows);
    expect(batches.map((batch) => batch.length)).toEqual([50, 50, 23]);
    expect(batches.flat()).toEqual(rows);
  });

  test("Gives each batch the passport numbers of the others, once each", () => {
    const row = (number?: string) => ({ passport: { number } });
    expect(
      otherPassportNumbersOf([
        [row("X0000001"), row(), row("X0000002")],
        [row("X0000003"), row("X0000003"), row("")],
        [row("X0000001")],
      ])
    ).toEqual([
      ["X0000003", "X0000001"],
      ["X0000001", "X0000002"],
      ["X0000001", "X0000002", "X0000003"],
    ]);
    expect(otherPassportNumbersOf([[row("X0000001")]])).toEqual([[]]);
  });

  test("Creates a stable source digest independent of object key order", async () => {
    const left = await digestPassengerImportSource("job-1", [{ a: 1, b: 2 }]);
    const reversedKeys = Object.fromEntries([
      ["b", 2],
      ["a", 1],
    ]);
    const right = await digestPassengerImportSource("job-1", [reversedKeys]);
    expect(right).toBe(left);
  });

  test("Reports each committed batch before starting the next one", async () => {
    const events: string[] = [];
    const results = await runPassengerImportBatchSequence(
      [["a"], ["b"], ["c"]],
      (rows, batchIndex) => {
        events.push(`commit:${batchIndex}:${rows[0]}`);
        return Promise.resolve(rows[0]);
      },
      ({ batchTotal, completedBatches }) => {
        events.push(`progress:${completedBatches}/${batchTotal}`);
      }
    );
    expect(results).toEqual(["a", "b", "c"]);
    expect(events).toEqual([
      "commit:0:a",
      "progress:1/3",
      "commit:1:b",
      "progress:2/3",
      "commit:2:c",
      "progress:3/3",
    ]);
  });

  test("Builds one preview request per batch with the other rows' numbers and source digest", async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({
      id: `row-${index}`,
      importKind: "passport",
      passport: { number: index === 0 || index === 50 ? "X0000001" : "" },
    }));
    const previews = await passengerImportPreviewRequests("job-1", rows);
    const commits = await passengerImportCommitRequests("job-1", rows);
    expect(previews.map((request) => request.rows.length)).toEqual([50, 1]);
    expect(previews.map((request) => request.otherPassportNumbers)).toEqual([
      ["X0000001"],
      ["X0000001"],
    ]);
    expect(previews.map((request) => request.sourceDigest)).toEqual([
      expect.stringMatching(DIGEST_PATTERN),
      expect.stringMatching(DIGEST_PATTERN),
    ]);
    expect(previews[0]?.sourceDigest).toBe(previews[1]?.sourceDigest);
    expect(previews[0]?.sourceDigest).toBe(commits[0]?.operation.sourceDigest);
    expect(previews.flatMap((request) => request.rows)).toEqual(rows);
  });

  test("Carries each commit batch every row and its manifest without client refusal text", async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({
      id: `row-${index}`,
      importKind: index % 2 ? "passport" : "passenger",
      passport: { number: index === 7 || index === 50 ? "X0000001" : "" },
    }));
    const requests = await passengerImportCommitRequests("job-1", rows);
    expect(requests.map((request) => request.rows.length)).toEqual([50, 1]);
    expect(requests.map((request) => "refusedRows" in request)).toEqual([false, false]);
    expect(requests[0]?.operation).toEqual({
      batchIndex: 0,
      batchTotal: 2,
      complete: false,
      importKinds: ["passenger", "passport"],
      sourceDigest: expect.stringMatching(DIGEST_PATTERN),
      total: 51,
    });
    expect(requests[1]?.operation).toMatchObject({
      batchIndex: 1,
      batchTotal: 2,
      complete: true,
      importKinds: ["passenger", "passport"],
      total: 51,
    });
    expect(requests[0]?.operation.sourceDigest).toBe(requests[1]?.operation.sourceDigest);
    expect(requests.map((request) => request.otherPassportNumbers)).toEqual([
      ["X0000001"],
      ["X0000001"],
    ]);
    expect(requests.flatMap((request) => request.rows)).toEqual(rows);
  });

  test("Sends commit requests without client refusal fields and refuses an empty import", async () => {
    const rows = [{ id: "row-1", importKind: "passport", passport: { number: "" } }];
    const single = await passengerImportCommitRequests("job-1", rows);
    expect(single).toHaveLength(1);
    expect(single[0]).not.toHaveProperty("refusedRows");
    expect(single[0]?.operation).toMatchObject({
      batchIndex: 0,
      batchTotal: 1,
      complete: true,
      total: 1,
    });
    await expect(passengerImportCommitRequests("job-1", [])).rejects.toThrow("at least one row");
  });

  test("Carries same-name mates and whole-sheet brand-new PNR seats across batches", async () => {
    const rows = Array.from({ length: 55 }, (_, index) => ({
      fullName: index === 0 || index === 50 ? "Kumar Amit" : `Guest ${index}`,
      id: `row-${index}`,
      importKey: index === 0 || index === 50 ? "kumar-amit||" : `guest-${index}||`,
      importKind: "passport",
      passport: { number: "" },
      ticketing: { internationalPnr: "GRP55" },
    }));
    const previews = await passengerImportPreviewRequests("job-1", rows);
    const requests = await passengerImportCommitRequests("job-1", rows);
    expect(requests.map(({ rows: batchRows }) => batchRows.length)).toEqual([50, 5]);
    expect(previews.map(({ otherRows }) => otherRows.length)).toEqual([1, 1]);
    expect(requests.map(({ otherRows }) => otherRows)).toEqual([
      [
        expect.objectContaining({
          fullName: "Kumar Amit",
          importKey: "kumar-amit||",
          isEarlier: false,
        }),
      ],
      [
        expect.objectContaining({
          fullName: "Kumar Amit",
          importKey: "kumar-amit||",
          isEarlier: true,
        }),
      ],
    ]);
    expect(requests.map(({ initialPnrSeats }) => initialPnrSeats)).toEqual([
      [{ pnrCode: "GRP55", seatCount: 55 }],
      [{ pnrCode: "GRP55", seatCount: 55 }],
    ]);
    expect(requests.map(({ operation }) => operation.sourceDigest)).toEqual([
      expect.stringMatching(DIGEST_PATTERN),
      expect.stringMatching(DIGEST_PATTERN),
    ]);
    expect(requests[0]?.operation.sourceDigest).toBe(requests[1]?.operation.sourceDigest);
    expect(previews.map(({ sourceDigest }) => sourceDigest)).toEqual([
      requests[0]?.operation.sourceDigest,
      requests[0]?.operation.sourceDigest,
    ]);
  });

  test("Counts every ticket a sheet makes on a brand-new PNR across its rows", async () => {
    const rows = [
      {
        id: "row-1",
        importKind: "passport",
        passport: { number: "" },
        ticketing: {
          domesticPnr: "DOM1",
          domesticTicket: "D-1 / D-2",
          internationalPnr: "INT1 /  / INT2",
        },
      },
      {
        id: "row-2",
        importKind: "passport",
        passport: { number: "" },
        ticketing: { domesticPnr: "int1", internationalPnr: "INT2" },
      },
    ];
    const [request] = await passengerImportCommitRequests("job-1", rows);
    const seats = [...(request?.initialPnrSeats ?? [])].sort((left, right) =>
      left.pnrCode.localeCompare(right.pnrCode)
    );
    expect(seats).toEqual([
      { pnrCode: "DOM1", seatCount: 2 },
      { pnrCode: "INT1", seatCount: 2 },
      { pnrCode: "INT2", seatCount: 2 },
    ]);
  });

  test("Combines bounded batch results into the existing modal contract", () => {
    const result = combinePassengerImportBatchResults(
      [
        {
          accepted: 50,
          batches: [{ batchId: "batch-1", errors: [], status: "completed" }],
          completed: true,
          created: 40,
          failed: 0,
          operationId: "operation-1",
          processed: 50,
          remaining: 0,
          roomSummary: { Twin: 40 },
          rowResults: [],
          total: 50,
          updated: 10,
        },
        {
          accepted: 23,
          batches: [{ batchId: "batch-2", errors: [], status: "completed" }],
          completed: true,
          created: 20,
          failed: 0,
          guardianLinks: {
            linked: 2,
            warnings: [{ fullName: "Isha Rao", message: "Guardian Anil Rao not linked" }],
          },
          operationId: "operation-1",
          processed: 23,
          remaining: 0,
          roomSummary: { Single: 3, Twin: 20 },
          rowResults: [],
          total: 23,
          updated: 3,
        },
      ],
      73
    );
    expect(result).toMatchObject({
      accepted: 73,
      created: 60,
      guardianLinks: {
        linked: 2,
        warnings: [{ fullName: "Isha Rao", message: "Guardian Anil Rao not linked" }],
      },
      operationId: "operation-1",
      processed: 73,
      roomSummary: { Single: 3, Twin: 60 },
      total: 73,
      updated: 13,
    });
  });
});
