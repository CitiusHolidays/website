import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";

/**
 * The address the preview worker fetches a customer's document from, passports among them. It is on
 * the open internet, so whatever is wrong with a request, nothing of the file may come back.
 */
const ADDRESS = "/internal/document-preview-sources/";
const NOW = Date.parse("2026-11-12T06:00:00Z");
const SECRET = "made-up-worker-secret";
const HEADER = "x-document-preview-worker-secret";
const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("DOCUMENT_PREVIEW_ROLLOUT_STAGE", "all");
  vi.stubEnv("DOCUMENT_PREVIEW_WORKER_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Two documents, each being prepared by a worker of its own. */
async function open() {
  const t = convexTest({ modules, schema });
  const file = (name: string) =>
    t.run(async (ctx) => {
      const queryId = await ctx.db.insert("queries", {
        clientName: name,
        contractingStatus: "Query Received",
        createdAt: NOW,
        createdBy: "made-up",
        paxCount: 2,
        queryCode: name,
        queryType: "FIT",
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
        updatedAt: NOW,
      });
      const storageId = await ctx.storage.store(new Blob([`words of ${name}`], { type: WORD }));
      const fileId = await ctx.db.insert("commercialFiles", {
        category: "workingFile",
        createdAt: NOW,
        createdBy: "made-up",
        fileName: `${name}.docx`,
        fileSize: 5,
        lifecycle: "active",
        mimeType: WORD,
        queryId,
        sourceCode: name,
        sourceId: String(queryId),
        sourceLabel: name,
        sourceType: "query",
        storageId,
        teamArea: "sales",
        updatedAt: NOW,
        uploaderTeam: "Sales",
      });
      const operationId = await ctx.db.insert("documentPreviewOperations", {
        attemptCount: 1,
        createdAt: NOW,
        generation: 1,
        leaseExpiresAt: NOW + 600_000,
        leaseId: `lease of ${name}`,
        previewKind: "word",
        sourceId: String(fileId),
        sourceMimeType: WORD,
        sourceSize: 5,
        sourceStorageId: storageId,
        sourceType: "commercialFile",
        status: "preparing",
        updatedAt: NOW,
        warningCodes: [],
      });
      return { fileId, leaseId: `lease of ${name}`, operationId, storageId };
    });
  const [asha, ravi] = [await file("Asha"), await file("Ravi")];
  const issue = ({ leaseId, operationId }: typeof asha) =>
    t.action(internal.crm.documentPreviewActions.getClaimedSourceFile, {
      generation: 1,
      leaseId,
      operationId,
    });
  const ticket = async (one: typeof asha) => (await issue(one)).deliveryToken;
  const fetchWith = (token: string, headers: Record<string, string> = { [HEADER]: SECRET }) =>
    t.fetch(ADDRESS + token, { headers, method: "GET" });
  return { asha, fetchWith, issue, ravi, t, ticket };
}

async function expectNothing(response: Response, status = 404) {
  const words = await response.text();
  expect(words).not.toContain("words of");
  expect(words).not.toMatch(/Asha|Ravi/);
  expect(response.headers.get("Content-Disposition")).toBeNull();
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.status).toBe(status);
}

describe("the address that hands a document to the preview worker", () => {
  test("gives the worker the one file its token is for, once", async () => {
    const { asha, fetchWith, ravi, ticket } = await open();
    const [forAsha, forRavi] = [await ticket(asha), await ticket(ravi)];
    const first = await fetchWith(forAsha);
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toContain("no-store");
    expect(await first.text()).toBe("words of Asha");
    await expectNothing(await fetchWith(forAsha));
    // Somebody else's use of their own token does not use up this one.
    expect(await (await fetchWith(forRavi)).text()).toBe("words of Ravi");
  });

  test("gives the file to only one of two that ask in the same moment", async () => {
    const { asha, fetchWith, ticket } = await open();
    const token = await ticket(asha);
    const answers = await Promise.all([fetchWith(token), fetchWith(token)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 404]);
  });

  test("gives nothing once the token is too old", async () => {
    const [{ asha, fetchWith, issue }, other] = await Promise.all([open(), open()]);
    const [{ deliveryToken, expiresAt }, inTime] = await Promise.all([
      issue(asha),
      other.ticket(other.asha),
    ]);
    expect(expiresAt - NOW).toBeLessThanOrEqual(10 * 60_000);
    vi.setSystemTime(expiresAt - 1);
    expect((await other.fetchWith(inTime)).status).toBe(200);
    vi.setSystemTime(expiresAt);
    await expectNothing(await fetchWith(deliveryToken));
  });

  test.each([
    ["made up", "A".repeat(43)],
    ["too short", "short"],
    ["empty", ""],
    ["a path", "..%2F..%2Fportal"],
  ])("gives nothing for a token that is %s", async (_what, token) => {
    const { asha, fetchWith, ticket } = await open();
    await ticket(asha);
    await expectNothing(await fetchWith(token));
  });

  test("gives nothing for the token of a person on a screen", async () => {
    const { asha, fetchWith, t, ticket } = await open();
    const token = await ticket(asha);
    await t.run(async (ctx) => {
      const [delivery] = await ctx.db.query("documentPreviewDeliveries").collect();
      await ctx.db.patch("documentPreviewDeliveries", delivery._id, { kind: "portal" });
    });
    await expectNothing(await fetchWith(token));
  });

  test("gives nothing without the worker's own secret, and keeps the token for the worker", async () => {
    const { asha, fetchWith, ticket } = await open();
    const token = await ticket(asha);
    const wrong: Record<string, string>[] = [
      {},
      { [HEADER]: "" },
      { [HEADER]: "wrong" },
      { [HEADER]: `${SECRET}1` },
    ];
    for (const headers of wrong) {
      await expectNothing(await fetchWith(token, headers));
    }
    vi.stubEnv("DOCUMENT_PREVIEW_WORKER_SECRET", "");
    await expectNothing(await fetchWith(token, { [HEADER]: "" }));
    await expectNothing(await fetchWith(token));
    vi.stubEnv("DOCUMENT_PREVIEW_WORKER_SECRET", SECRET);
    expect((await fetchWith(token)).status).toBe(200);
  });

  test("gives nothing when another worker has taken over, or the file was replaced or deleted", async () => {
    const { asha, fetchWith, ravi, t, ticket } = await open();
    const [forAsha, forRavi] = [await ticket(asha), await ticket(ravi)];
    await t.run(async (ctx) => {
      await ctx.db.patch("documentPreviewOperations", asha.operationId, { leaseId: "another" });
      await ctx.db.patch("commercialFiles", ravi.fileId, {
        storageId: await ctx.storage.store(new Blob(["words of a newer file"])),
      });
    });
    await expectNothing(await fetchWith(forAsha));
    await expectNothing(await fetchWith(forRavi));

    const again = await open();
    const token = await again.ticket(again.asha);
    await again.t.run((ctx) => ctx.storage.delete(again.asha.storageId));
    await expectNothing(await again.fetchWith(token));
  });
});
