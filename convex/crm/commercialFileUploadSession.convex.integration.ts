import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";

/** Leave to upload one file: good once, for a while, for the person and the place it was given for. */

const GIVEN = {
  category: "workingFile",
  sourceId: "made-up-query",
  sourceType: "query",
  teamArea: "sales",
  token: "made-up-token",
} as const;
const OWNER = "https://upload-session.test|sales";
const REFUSED = "Upload session is invalid or expired";

async function harness() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  await t.mutation(internal.crm.commercialFiles.createUploadSession, {
    ...GIVEN,
    authUserId: OWNER,
  });
  const storageId = await t.run(async (ctx) => await ctx.storage.store(new Blob(["made up"])));
  const claim = async (changed: Record<string, string> = {}) =>
    await t.mutation(internal.crm.commercialFiles.claimUploadSession, {
      ...GIVEN,
      accessAuthUserId: OWNER,
      storageId,
      ...changed,
    });
  return { claim };
}

describe("Leave to upload a file", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("works once", async () => {
    const { claim } = await harness();
    expect(await claim()).toEqual({ success: true });
    await expect(claim()).rejects.toThrow(REFUSED);
  });

  test("runs out", async () => {
    const { claim } = await harness();
    vi.advanceTimersByTime(24 * 60 * 60 * 1000);
    await expect(claim()).rejects.toThrow(REFUSED);
  });

  test.each([
    ["another person", { accessAuthUserId: "https://upload-session.test|other" }],
    ["another record", { sourceId: "another-query" }],
    ["another kind of record", { sourceType: "proposal" }],
    ["another team's files", { teamArea: "accounts" }],
    ["another kind of file", { category: "proposalDoc" }],
    ["a made-up token", { token: "never-given" }],
  ])("is refused for %s, and still works where it was given", async (_what, changed) => {
    const { claim } = await harness();
    await expect(claim(changed)).rejects.toThrow(REFUSED);
    expect(await claim()).toEqual({ success: true });
  });
});
