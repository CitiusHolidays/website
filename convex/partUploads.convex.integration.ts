import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import betterAuthSchema from "./betterAuth/schema";
import { eraseCustomerAccount } from "./lib/accountErasure";
import {
  MAX_OPEN_PART_UPLOADS,
  MAX_PART_BODY_BYTES,
  MAX_PART_UPLOAD_BYTES,
  PART_UPLOAD_TTL_MS,
  UPLOAD_PART_BYTES,
} from "./lib/partUploads";
import { uploadPart } from "./partUploadHttp";
import schema from "./schema";
import { modules } from "./test.setup";

// Synthetic data only.
const betterAuthModules = import.meta.glob(["./betterAuth/**/*.ts", "!./betterAuth/**/*.test.ts"]);
const NOW = Date.parse("2026-12-01T06:00:00Z");
const HOUR = 60 * 60 * 1000;
const ISSUER = "https://part-uploads.test";
const STAFF = [
  { key: "director", roles: ["Directors"] },
  { key: "other", roles: ["Sales"] },
  { key: "submitter", roles: ["Sales"] },
] as const;
type StaffKey = (typeof STAFF)[number]["key"];

function harness() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  return t;
}
type Harness = ReturnType<typeof harness>;

function as(t: Harness, key: StaffKey) {
  return t.withIdentity({
    email: `${key}@part-uploads.test`,
    issuer: ISSUER,
    subject: key,
    tokenIdentifier: `${ISSUER}|${key}`,
  });
}

/** Staff, and one unsent expense of the submitter's. */
async function seed() {
  const t = harness();
  await t.run(async (ctx) => {
    let managerId: Id<"staffUsers"> | undefined;
    for (const { key, roles } of STAFF) {
      const email = `${key}@part-uploads.test`;
      const id = await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        email,
        emailNormalized: email,
        name: `Synthetic ${key}`,
        reportingManagerStaffId: key === "submitter" ? managerId : undefined,
        roles: [...roles],
        updatedAt: NOW,
      });
      managerId ??= id;
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        legacyAuthUserId: key,
        status: "linked",
        updatedAt: NOW,
      });
    }
  });
  return { expenseId: await newExpense(t), t };
}

async function newExpense(t: Harness) {
  const { id } = await as(t, "submitter").mutation(api.crm.finance.createExpense, {
    amount: 1200,
    category: "Hotel",
    expenseDate: "2026-12-01",
    paidBy: "Employee",
  });
  return id;
}

/** Repeatable random numbers, so a failing case can be run again by its number. */
function randomFrom(seedNumber: number) {
  let state = seedNumber * 7919;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return Math.floor((state / 2_147_483_647) * below);
  };
}

function bytesOf(size: number, seedNumber = 1) {
  const random = randomFrom(seedNumber);
  return Uint8Array.from({ length: size }, () => random(256));
}

async function sha256(bytes: BufferSource) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function claimFor(expenseId: string, bytes: Uint8Array<ArrayBuffer>) {
  return {
    expenseId,
    fileName: "till slip.jpg",
    fileSize: bytes.byteLength,
    mimeType: "image/jpeg",
    sha256: await sha256(bytes),
  };
}

function start(
  t: Harness,
  key: StaffKey,
  claim: Awaited<ReturnType<typeof claimFor>> & { replaces?: Id<"attachments"> }
) {
  return as(t, key).mutation(api.crm.expenseAttachments.startProofUpload, claim);
}

async function opened(t: Harness, claim: Parameters<typeof start>[2], key: StaffKey = "submitter") {
  const started = await start(t, key, claim);
  if (started.state !== "open") {
    throw new Error(`Expected an open upload, got ${started.state}`);
  }
  return started;
}

function finish(t: Harness, uploadId: string, key: StaffKey = "submitter") {
  return as(t, key).mutation(api.crm.expenseAttachments.finishProofUpload, { uploadId });
}

function partOf(bytes: Uint8Array<ArrayBuffer>, index: number, partBytes = UPLOAD_PART_BYTES) {
  return bytes.slice(index * partBytes, (index + 1) * partBytes);
}

async function send(
  t: Pick<Harness, "fetch">,
  uploadId: string,
  index: number | string,
  body: Uint8Array<ArrayBuffer>,
  headers: Record<string, string> = {}
) {
  const response = await t.fetch("/upload-part", {
    body,
    headers: { "X-Upload-Id": uploadId, "X-Upload-Part": String(index), ...headers },
    method: "POST",
  });
  return { body: await response.json(), status: response.status };
}

const STORED = { body: { stored: true }, status: 200 };

async function sendAll(
  t: Harness,
  uploadId: string,
  bytes: Uint8Array<ArrayBuffer>,
  key: StaffKey = "submitter"
) {
  const count = Math.ceil(bytes.byteLength / UPLOAD_PART_BYTES);
  const answers = await Promise.all(
    Array.from({ length: count }, (_, index) =>
      send(as(t, key), uploadId, index, partOf(bytes, index))
    )
  );
  expect(answers).toEqual(answers.map(() => STORED));
}

/** Today's way: the whole file to an upload address, then `attachProof`. */
async function sendWhole(
  t: Harness,
  expenseId: string,
  bytes: Uint8Array<ArrayBuffer>,
  { key = "submitter", mimeType = "image/jpeg" }: { key?: StaffKey; mimeType?: string } = {}
) {
  await as(t, key).action(api.crm.expenseAttachmentActions.generateUploadUrl, { expenseId });
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob([bytes], { type: mimeType })));
  await as(t, key).action(api.crm.expenseAttachmentActions.attachProof, {
    expenseId,
    fileName: "till slip.jpg",
    fileSize: bytes.byteLength,
    mimeType,
    storageId,
  });
}

async function sendInParts(
  t: Harness,
  expenseId: string,
  bytes: Uint8Array<ArrayBuffer>,
  key: StaffKey = "submitter"
) {
  const { uploadId } = await opened(t, await claimFor(expenseId, bytes), key);
  await sendAll(t, uploadId, bytes, key);
  expect(await finish(t, uploadId, key)).toEqual({ state: "finished" });
}

async function stored(t: Harness) {
  return await t.run(async (ctx) => {
    const receipts = await Promise.all(
      (await ctx.db.query("attachments").collect()).map(async (row) => {
        const storageId = ctx.db.system.normalizeId("_storage", row.storageId ?? "");
        const file = storageId && (await ctx.storage.get(storageId));
        return {
          digest: row.contentDigest,
          expenseId: row.entityId,
          fileName: row.fileName,
          id: row._id,
          mimeType: row.mimeType,
          sha256: file ? await sha256(await file.arrayBuffer()) : null,
          size: file?.size,
        };
      })
    );
    return {
      files: (await ctx.db.system.query("_storage").collect()).length,
      parts: (await ctx.db.query("partUploadParts").collect()).length,
      receipts,
      uploads: await ctx.db.query("partUploads").collect(),
    };
  });
}

/** Lets the work the server gave itself for "at once" run, without reaching the expiry days. */
async function settle(t: Harness) {
  for (let turn = 0; turn < 6; turn += 1) {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  }
}

async function answerOf<T>(run: () => Promise<T>) {
  try {
    await run();
    return "accepted";
  } catch (error) {
    return error instanceof ConvexError ? String(error.data) : `unexpected: ${String(error)}`;
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("a file sent in parts", () => {
  // Orders, repeats, pauses, lost answers, wrong bytes and strangers, made up from a number.
  test.each(Array.from({ length: 24 }, (_, index) => index + 1))(
    "arrives whole however its parts travel (%i)",
    async (seedNumber) => {
      const random = randomFrom(seedNumber);
      const { expenseId, t } = await seed();
      const edge = [1, UPLOAD_PART_BYTES - 1, UPLOAD_PART_BYTES, UPLOAD_PART_BYTES + 1][
        seedNumber - 1
      ];
      const bytes = bytesOf(edge ?? 1 + random(6 * UPLOAD_PART_BYTES), seedNumber);
      const claim = await claimFor(expenseId, bytes);
      const count = Math.ceil(bytes.byteLength / UPLOAD_PART_BYTES);
      const { missingParts, uploadId } = await opened(t, claim);
      const waiting = new Set(missingParts);
      expect([...waiting]).toEqual(Array.from({ length: count }, (_, index) => index));

      let steps = 0;
      while (waiting.size > 0) {
        steps += 1;
        const index = random(count);
        const part = partOf(bytes, index);
        // After a while only sending is left, so every case ends.
        switch (steps > 60 ? 0 : random(8)) {
          case 0:
          case 1:
          case 2:
            expect(await send(as(t, "submitter"), uploadId, index, part)).toEqual(STORED);
            waiting.delete(index);
            break;
          case 3:
            vi.setSystemTime(Date.now() + random(HOUR));
            break;
          case 4: {
            // The app was closed: starting again gives the same upload and what is still missing.
            const again = await opened(t, claim);
            expect(again).toMatchObject({ missingParts: [...waiting].sort((a, b) => a - b) });
            expect(again.uploadId).toBe(uploadId);
            break;
          }
          case 5:
            expect(await finish(t, uploadId)).toEqual({
              missingParts: [...waiting].sort((a, b) => a - b),
              state: "incomplete",
            });
            break;
          case 6: {
            const wrong = part.map((byte) => 255 - byte);
            if (!waiting.has(index)) {
              expect(await send(as(t, "submitter"), uploadId, index, wrong)).toEqual({
                body: { error: "UPLOAD_PART_CONFLICT" },
                status: 409,
              });
            }
            const short = await send(as(t, "submitter"), uploadId, index, part.slice(1));
            expect(short.status).toBe(400);
            break;
          }
          default:
            expect(await send(as(t, "other"), uploadId, index, part)).toEqual({
              body: { error: "UPLOAD_NOT_FOUND" },
              status: 404,
            });
        }
      }

      expect(await finish(t, uploadId)).toEqual({ state: "finished" });
      // The answer was lost, and a part was still on its way.
      expect(await finish(t, uploadId)).toEqual({ state: "finished" });
      expect(await send(as(t, "submitter"), uploadId, 0, partOf(bytes, 0))).toEqual(STORED);
      expect(await start(t, "submitter", claim)).toEqual({ state: "finished" });
      await settle(t);
      expect(await stored(t)).toMatchObject({
        files: 1,
        parts: 0,
        receipts: [
          {
            digest: claim.sha256,
            expenseId,
            fileName: "till slip.jpg",
            mimeType: "image/jpeg",
            sha256: claim.sha256,
            size: bytes.byteLength,
          },
        ],
      });
    }
  );

  test("is saved once when its parts and two finishes come together", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(3 * UPLOAD_PART_BYTES);
    const { uploadId } = await opened(t, await claimFor(expenseId, bytes));
    const submitter = as(t, "submitter");
    await Promise.all([
      ...[2, 0, 1, 1].map((index) => send(submitter, uploadId, index, partOf(bytes, index))),
      finish(t, uploadId),
      finish(t, uploadId),
    ]);
    await Promise.all([
      finish(t, uploadId),
      send(submitter, uploadId, 1, partOf(bytes, 1)),
      finish(t, uploadId),
    ]);
    await settle(t);
    expect(await stored(t)).toMatchObject({ files: 1, parts: 0, receipts: [{ expenseId }] });
  });

  test("keeps the first bytes of a part, and the hash decides who was right", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(2 * UPLOAD_PART_BYTES);
    const claim = await claimFor(expenseId, bytes);
    const wrong = partOf(bytes, 0).map((byte) => 255 - byte);
    const submitter = as(t, "submitter");

    // The wrong bytes came second: refused as often as they come, and the file is still whole.
    const good = await opened(t, claim);
    await sendAll(t, good.uploadId, bytes);
    const refusals = await Promise.all(
      [1, 2, 3].map(() => send(submitter, good.uploadId, 0, wrong))
    );
    expect(refusals.map((refusal) => refusal.status)).toEqual([409, 409, 409]);
    expect(await finish(t, good.uploadId)).toEqual({ state: "finished" });

    // The wrong bytes came first: the good ones are refused, finishing says so, and it starts anew.
    const secondId = await newExpense(t);
    const second = { ...claim, expenseId: secondId };
    const bad = await opened(t, second);
    await send(submitter, bad.uploadId, 0, wrong);
    expect((await send(submitter, bad.uploadId, 0, partOf(bytes, 0))).status).toBe(409);
    await send(submitter, bad.uploadId, 1, partOf(bytes, 1));
    expect(await finish(t, bad.uploadId)).toEqual({ state: "damaged" });
    await settle(t);
    expect(await stored(t)).toMatchObject({ files: 1, parts: 0, receipts: [{ expenseId }] });
    const fresh = await opened(t, second);
    expect(fresh.uploadId).not.toBe(bad.uploadId);
    expect(fresh.missingParts).toEqual([0, 1]);
    await sendAll(t, fresh.uploadId, bytes);
    expect(await finish(t, fresh.uploadId)).toEqual({ state: "finished" });
  });

  test("deletes itself three days after it began, however late its last part came", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(70 * 1024);
    const claim = await claimFor(expenseId, bytes);
    const { expiresAt, uploadId } = await opened(t, claim);
    expect(Math.round((expiresAt - NOW) / HOUR)).toBe(PART_UPLOAD_TTL_MS / HOUR);
    await send(as(t, "submitter"), uploadId, 0, partOf(bytes, 0));
    vi.advanceTimersByTime(expiresAt - Date.now() - 1);
    expect(await send(as(t, "submitter"), uploadId, 1, partOf(bytes, 1))).toEqual(STORED);
    expect((await stored(t)).parts).toBe(2);

    vi.advanceTimersByTime(1);
    expect((await send(as(t, "submitter"), uploadId, 2, partOf(bytes, 2))).status).toBe(404);
    await expect(finish(t, uploadId)).rejects.toThrow("UPLOAD_NOT_FOUND");
    await settle(t);
    expect(await stored(t)).toMatchObject({ parts: 0, uploads: [] });
    expect((await opened(t, claim)).missingParts).toEqual([0, 1, 2]);
  });

  test("a finished upload leaves nothing behind after three days", async () => {
    const { expenseId, t } = await seed();
    await sendInParts(t, expenseId, bytesOf(1000));
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(await stored(t)).toMatchObject({ files: 1, parts: 0, uploads: [] });
  });

  test("repeats after it finished change nothing, whatever happened to the receipt since", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(2 * UPLOAD_PART_BYTES);
    const { uploadId } = await opened(t, await claimFor(expenseId, bytes));
    await sendAll(t, uploadId, bytes);
    await finish(t, uploadId);
    await settle(t);
    await sendWhole(t, expenseId, bytesOf(500, 2), { key: "director" });
    await t.run((ctx) => ctx.db.patch("expenseEntries", expenseId, { approvalStatus: "Approved" }));
    const before = await stored(t);
    expect(await finish(t, uploadId)).toEqual({ state: "finished" });
    expect(await send(as(t, "submitter"), uploadId, 1, partOf(bytes, 1))).toEqual(STORED);
    expect(await stored(t)).toEqual(before);
  });

  test("deletes more parts than one clean-up step takes", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(130 * UPLOAD_PART_BYTES);
    await sendInParts(t, expenseId, bytes);
    await settle(t);
    expect((await stored(t)).parts).toBe(0);
  });
});

describe("how much one person may have on the way", () => {
  test("a number of uploads and of bytes, counted per person and freed by finishing", async () => {
    const { expenseId, t } = await seed();
    const small = await claimFor(expenseId, bytesOf(10));
    const digest = (index: number) => index.toString(16).padStart(64, "0");
    const all = await Promise.all(
      Array.from({ length: MAX_OPEN_PART_UPLOADS }, (_, index) =>
        opened(t, { ...small, sha256: index ? digest(index) : small.sha256 })
      )
    );
    await expect(start(t, "submitter", { ...small, sha256: digest(99) })).rejects.toThrow(
      "UPLOAD_LIMIT_REACHED"
    );
    // The ones already open go on, and nobody else is held up.
    expect((await opened(t, small)).uploadId).toBe(all[0].uploadId);
    await opened(t, { ...small, sha256: digest(99) }, "director");
    await sendAll(t, all[0].uploadId, bytesOf(10));
    await finish(t, all[0].uploadId);
    const other = await claimFor(await newExpense(t), bytesOf(10));
    await opened(t, other);
  });

  test("five of the largest files, and a larger file is told to go the ordinary way", async () => {
    const { expenseId, t } = await seed();
    const claim = { ...(await claimFor(expenseId, bytesOf(10))), fileSize: MAX_PART_UPLOAD_BYTES };
    const digest = (index: number) => String(index).repeat(64);
    await Promise.all(
      [1, 2, 3, 4, 5].map((index) => opened(t, { ...claim, sha256: digest(index) }))
    );
    await expect(start(t, "submitter", { ...claim, sha256: digest(6) })).rejects.toThrow(
      "UPLOAD_LIMIT_REACHED"
    );
    await expect(
      start(t, "submitter", { ...claim, fileSize: MAX_PART_UPLOAD_BYTES + 1 })
    ).rejects.toThrow("UPLOAD_TOO_LARGE_FOR_PARTS");
  });
});

describe("the checks on a receipt are today's checks", () => {
  type Change = (t: Harness, expenseId: Id<"expenseEntries">) => Promise<void>;

  // The change happens while the file is on its way. Both ways must then say the same.
  test.each<[string, string, Change]>([
    [
      "nothing changes",
      "accepted",
      async () => {
        // The plain case.
      },
    ],
    [
      "the expense is submitted",
      "accepted",
      async (t, expenseId) => {
        await as(t, "submitter").mutation(api.crm.finance.submitExpenseForApproval, { expenseId });
      },
    ],
    [
      "the expense is approved",
      "Approved expenses cannot have their proof changed",
      (t, expenseId) =>
        t.run((ctx) => ctx.db.patch("expenseEntries", expenseId, { approvalStatus: "Approved" })),
    ],
    [
      "the expense becomes someone else's",
      "FORBIDDEN",
      (t, expenseId) =>
        t.run((ctx) => ctx.db.patch("expenseEntries", expenseId, { createdBy: `${ISSUER}|other` })),
    ],
    [
      "the person is switched off",
      "FORBIDDEN",
      (t) =>
        t.run(async (ctx) => {
          const submitter = await ctx.db
            .query("staffUsers")
            .filter((q) => q.eq(q.field("authUserId"), `${ISSUER}|submitter`))
            .unique();
          if (submitter) {
            await ctx.db.patch("staffUsers", submitter._id, { active: false });
          }
        }),
    ],
  ])("when %s: %s", async (_name, answer, change) => {
    const bytes = bytesOf(2 * UPLOAD_PART_BYTES);
    const { expenseId: wholeId, t } = await seed();
    const partsId = await newExpense(t);
    const claim = await claimFor(partsId, bytes);
    const { uploadId } = await opened(t, claim);
    await sendAll(t, uploadId, bytes);
    await as(t, "submitter").action(api.crm.expenseAttachmentActions.generateUploadUrl, {
      expenseId: wholeId,
    });
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob([bytes], { type: "image/jpeg" }))
    );
    await change(t, wholeId);
    await change(t, partsId);

    const whole = await answerOf(() =>
      as(t, "submitter").action(api.crm.expenseAttachmentActions.attachProof, {
        expenseId: wholeId,
        fileName: claim.fileName,
        fileSize: claim.fileSize,
        mimeType: claim.mimeType,
        storageId,
      })
    );
    expect([whole, await answerOf(() => finish(t, uploadId))]).toEqual([answer, answer]);
    const late = await send(as(t, "submitter"), uploadId, 0, partOf(bytes, 0));
    if (answer === "accepted") {
      expect(late).toEqual(STORED);
      const [a, b] = await t.run((ctx) =>
        Promise.all([wholeId, partsId].map((id) => ctx.db.get("expenseEntries", id)))
      );
      const seen = (row: typeof a) => [
        row?.approvalStatus,
        row?.approvalVersion,
        row?.proofDigest,
        row?.managerReviewStatus,
      ];
      expect(seen(b)).toEqual(seen(a));
      expect(b?.proofDigest).toBe(claim.sha256);
    } else {
      expect(late).toEqual({ body: { error: answer }, status: 403 });
      expect((await stored(t)).receipts).toEqual([]);
    }
  });

  test("types and sizes are refused with the same words, before anything is sent", async () => {
    const { expenseId, t } = await seed();
    const claim = await claimFor(expenseId, bytesOf(10));
    const type = "File type not allowed. Use PDF, Office, or image files.";
    const size = "Each file must be between 1 byte and 15 MB.";
    const answers = await Promise.all(
      [
        { mimeType: "text/html" },
        { mimeType: "" },
        { fileSize: 0 },
        { fileSize: 1.5 },
        { fileSize: 15 * 1024 * 1024 + 1 },
        { sha256: "nothex" },
      ].map((change) => answerOf(() => start(t, "submitter", { ...claim, ...change })))
    );
    expect(answers).toEqual([type, type, size, size, size, "UPLOAD_PART_INVALID"]);
    await expect(sendWhole(t, expenseId, bytesOf(10), { mimeType: "text/html" })).rejects.toThrow(
      type
    );
    expect((await stored(t)).uploads).toEqual([]);
  });

  test("a file name or type of any length cannot fill the store", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(10);
    const claim = {
      ...(await claimFor(expenseId, bytes)),
      fileName: `${"🧾".repeat(200_000)}.jpg`,
      mimeType: `image/JPEG; note=${"x".repeat(500_000)}`,
    };
    const { uploadId } = await opened(t, claim);
    expect((await opened(t, claim)).uploadId).toBe(uploadId);
    const [row] = (await stored(t)).uploads;
    expect(row?.mimeType).toBe("image/jpeg");
    expect(Array.from(row?.fileName ?? "")).toHaveLength(255);
    await sendAll(t, uploadId, bytes);
    expect(await finish(t, uploadId)).toEqual({ state: "finished" });
    expect((await stored(t)).receipts[0]?.fileName).toMatch(/^🧾+\.jpg$/u);
    expect(
      await answerOf(() =>
        start(t, "submitter", { ...claim, mimeType: `image/${"x".repeat(500_000)}` })
      )
    ).toBe("File type not allowed. Use PDF, Office, or image files.");
  });

  test("only someone who may change the expense's receipt can start", async () => {
    const { expenseId, t } = await seed();
    const claim = await claimFor(expenseId, bytesOf(10));
    expect(
      await Promise.all([
        answerOf(() => start(t, "other", claim)),
        answerOf(() =>
          as(t, "other").action(api.crm.expenseAttachmentActions.generateUploadUrl, { expenseId })
        ),
        answerOf(() => t.mutation(api.crm.expenseAttachments.startProofUpload, claim)),
      ])
    ).toEqual(["FORBIDDEN", "FORBIDDEN", "FORBIDDEN"]);
  });
});

describe("an expense that already has a receipt", () => {
  test("keeps it until the person agrees to replace that very one", async () => {
    const { expenseId, t } = await seed();
    const mine = await claimFor(expenseId, bytesOf(UPLOAD_PART_BYTES, 1));
    const { uploadId } = await opened(t, mine);
    await sendAll(t, uploadId, bytesOf(UPLOAD_PART_BYTES, 1));

    // Meanwhile somebody puts another receipt on it from the CRM.
    await sendWhole(t, expenseId, bytesOf(500, 2), { key: "director" });
    const [first] = (await stored(t)).receipts;
    const hasReceipt = { attachmentId: first.id, state: "hasReceipt" };
    expect(await finish(t, uploadId)).toEqual(hasReceipt);
    expect(await start(t, "submitter", mine)).toEqual(hasReceipt);
    expect((await stored(t)).receipts).toEqual([first]);

    // They agree, but by then it was replaced once more: they have not seen that one.
    const agreed = await opened(t, { ...mine, replaces: first.id });
    expect(agreed).toMatchObject({ missingParts: [], uploadId });
    await sendWhole(t, expenseId, bytesOf(500, 3), { key: "director" });
    const [second] = (await stored(t)).receipts;
    expect(await finish(t, uploadId)).toEqual({ attachmentId: second.id, state: "hasReceipt" });

    await opened(t, { ...mine, replaces: second.id });
    expect(await finish(t, uploadId)).toEqual({ state: "finished" });
    await settle(t);
    expect(await stored(t)).toMatchObject({ files: 1, receipts: [{ sha256: mine.sha256 }] });
  });

  test("is done when that receipt is this very file, whichever way it came", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(UPLOAD_PART_BYTES + 5);
    const claim = await claimFor(expenseId, bytes);
    const { uploadId } = await opened(t, claim);
    await sendAll(t, uploadId, bytes);
    // The phone had also tried the ordinary way, and that one arrived after all.
    await sendWhole(t, expenseId, bytes);
    const before = (await stored(t)).receipts;
    expect(await finish(t, uploadId)).toEqual({ state: "finished" });
    await settle(t);
    expect(await stored(t)).toMatchObject({ files: 1, parts: 0, receipts: before });
  });

  test("clears what was on its way when the next start finds it done", async () => {
    const { expenseId, t } = await seed();
    const otherId = await newExpense(t);
    const bytes = bytesOf(2 * UPLOAD_PART_BYTES);
    const claim = await claimFor(expenseId, bytes);
    const [mine, other] = await Promise.all([
      opened(t, claim),
      claimFor(otherId, bytes).then((otherClaim) => opened(t, otherClaim)),
    ]);
    await Promise.all([mine, other].map(({ uploadId }) => sendAll(t, uploadId, bytes)));
    await sendWhole(t, expenseId, bytes);
    expect(await start(t, "submitter", claim)).toEqual({ state: "finished" });
    await settle(t);
    const left = await stored(t);
    expect(left.uploads.map((row) => row._id)).toEqual([other.uploadId]);
    expect(left.parts).toBe(2);
  });

  test("takes a new one when the receipt to replace is already gone", async () => {
    const { expenseId, t } = await seed();
    await sendWhole(t, expenseId, bytesOf(500, 2));
    const [{ id }] = (await stored(t)).receipts;
    const bytes = bytesOf(900, 3);
    const { uploadId } = await opened(t, { ...(await claimFor(expenseId, bytes)), replaces: id });
    await sendAll(t, uploadId, bytes);
    await t
      .withIdentity({
        issuer: ISSUER,
        subject: "submitter",
        tokenIdentifier: `${ISSUER}|submitter`,
      })
      .mutation(internal.crm.expenseAttachments.deleteExpenseProof, { attachmentId: id });
    expect(await finish(t, uploadId)).toEqual({ state: "finished" });
  });
});

describe("what takes an upload away", () => {
  async function twoUploads() {
    const { expenseId: keptId, t } = await seed();
    const goneId = await newExpense(t);
    const bytes = bytesOf(2 * UPLOAD_PART_BYTES);
    const [gone, kept] = [
      await opened(t, await claimFor(goneId, bytes)),
      await opened(t, await claimFor(keptId, bytes)),
    ];
    await sendAll(t, gone.uploadId, bytes);
    await sendAll(t, kept.uploadId, bytes);
    return { bytes, gone, goneId, kept, t };
  }

  async function expectOnlyKept({ bytes, gone, kept, t }: Awaited<ReturnType<typeof twoUploads>>) {
    // The upload itself goes in the same step, so nothing can be added or finished after it.
    expect((await stored(t)).uploads.map((row) => row._id)).toEqual([kept.uploadId]);
    expect((await send(as(t, "submitter"), gone.uploadId, 0, partOf(bytes, 0))).status).toBe(404);
    expect(await answerOf(() => finish(t, gone.uploadId))).toBe("UPLOAD_NOT_FOUND");
    await settle(t);
    expect((await stored(t)).parts).toBe(2);
    expect(await finish(t, kept.uploadId)).toEqual({ state: "finished" });
  }

  test("deleting the expense", async () => {
    const setup = await twoUploads();
    await as(setup.t, "submitter").mutation(api.crm.finance.removeExpense, {
      expenseId: setup.goneId,
    });
    await expectOnlyKept(setup);
    expect(
      await answerOf(async () =>
        start(setup.t, "submitter", await claimFor(setup.goneId, setup.bytes))
      )
    ).toBe("Expense not found");
  });

  test("deleting its Job Card", async () => {
    const setup = await twoUploads();
    const jobCardId = await setup.t.run(async (ctx) => {
      const id = await ctx.db.insert("jobCards", {
        clientName: "Synthetic client",
        confirmedPax: 1,
        createdAt: NOW,
        createdBy: `${ISSUER}|director`,
        destination: "Goa",
        jobCode: "JC-9001-PU",
        status: "Open",
        updatedAt: NOW,
      });
      await ctx.db.patch("expenseEntries", setup.goneId, { jobCardId: id });
      return id;
    });
    await as(setup.t, "director").mutation(api.crm.jobCards.remove, { jobCardId });
    for (let turn = 0; turn < 60; turn += 1) {
      vi.advanceTimersByTime(1);
      await setup.t.finishInProgressScheduledFunctions();
    }
    expect(await setup.t.run((ctx) => ctx.db.get("expenseEntries", setup.goneId))).toBeNull();
    await expectOnlyKept(setup);
  });

  test("cleaning up a test run", async () => {
    const setup = await twoUploads();
    vi.stubEnv("E2E_PROVISIONING_TARGET", "development");
    vi.stubEnv("E2E_SEED_SECRET", "integration-secret");
    vi.stubEnv("E2E_TARGET_ID", "development-integration");
    const run = {
      runId: "018fbe7a-62c8-7f35-9d2f-2d3f53f9e000",
      targetId: "development-integration",
    };
    await setup.t.mutation(internal.crm.e2eRunOwnership.begin, {
      ...run,
      authUserIds: [`${ISSUER}|submitter`],
    });
    await setup.t.run(async (ctx) => {
      await ctx.db.insert("e2eOwnedRecords", {
        cleanupOrder: 50,
        createdAt: NOW,
        documentId: setup.goneId,
        runId: run.runId,
        storageIds: [],
        tableName: "expenseEntries",
      });
      const row = await ctx.db.query("e2eRuns").first();
      if (row) {
        await ctx.db.patch("e2eRuns", row._id, { ownedCount: 1 });
      }
    });
    await setup.t.mutation(internal.crm.e2eRunOwnership.cleanupPage, { ...run, pageSize: 10 });
    vi.unstubAllEnvs();
    await expectOnlyKept(setup);
  });

  test("deleting the person's account", async () => {
    const { expenseId, t } = await seed();
    const directorsId = await newExpense(t);
    const bytes = bytesOf(2 * UPLOAD_PART_BYTES);
    const mine = await opened(t, await claimFor(expenseId, bytes));
    await sendAll(t, mine.uploadId, bytes);
    await sendInParts(t, await newExpense(t), bytesOf(20));
    const theirs = await opened(t, await claimFor(directorsId, bytes), "director");
    await sendAll(t, theirs.uploadId, bytes, "director");

    const login = await t.mutation(components.betterAuth.adapter.create, {
      input: {
        data: {
          createdAt: NOW,
          email: "submitter@part-uploads.test",
          emailVerified: true,
          name: "Synthetic submitter",
          updatedAt: NOW,
        },
        model: "user",
      },
    });
    await t.run((ctx) =>
      eraseCustomerAccount(ctx, {
        betterAuthUserIds: [String(login._id)],
        entitlements: "revoke",
        identityIds: [`${ISSUER}|submitter`],
        loginEmails: ["submitter@part-uploads.test"],
        now: NOW,
        tombstone: "deleted-account",
      })
    );
    expect((await stored(t)).uploads.map((row) => row._id)).toEqual([theirs.uploadId]);
    await settle(t);
    expect((await stored(t)).parts).toBe(2);
  });
});

describe("POST /upload-part", () => {
  test("refuses by size and sign-in before it reads the body", async () => {
    const { expenseId, t } = await seed();
    const { uploadId } = await opened(t, await claimFor(expenseId, bytesOf(10)));
    const untouched = () => {
      const read = vi.fn();
      const body = new ReadableStream({ pull: read }, { highWaterMark: 0 });
      return { body, read };
    };
    const attempt = async (caller: Pick<Harness, "fetch">, headers: Record<string, string>) => {
      const { body, read } = untouched();
      const init: RequestInit & { duplex: "half" } = {
        body,
        duplex: "half",
        headers: { "X-Upload-Id": uploadId, "X-Upload-Part": "0", ...headers },
        method: "POST",
      };
      const response = await caller.fetch("/upload-part", init);
      expect(read).not.toHaveBeenCalled();
      return [response.status, await response.json()];
    };
    const tooLong = { "Content-Length": String(MAX_PART_BODY_BYTES + 1) };
    expect(await attempt(t, {})).toEqual([401, { error: "UNAUTHORIZED" }]);
    expect(await attempt(t, tooLong)).toEqual([413, { error: "UPLOAD_PART_INVALID" }]);
    expect(await attempt(as(t, "submitter"), tooLong)).toEqual([
      413,
      { error: "UPLOAD_PART_INVALID" },
    ]);
    expect(await attempt(as(t, "submitter"), { "X-Upload-Part": "-1" })).toEqual([
      400,
      { error: "UPLOAD_PART_INVALID" },
    ]);
  });

  test("a token the server rejects reads as signed out, so the phone gets a new one", async () => {
    const refusing = {
      auth: { getUserIdentity: () => Promise.reject(new Error("expired")) },
    };
    // SAFETY: Convex keeps the plain handler on the function; only `auth` is reached here.
    const { _handler } = uploadPart as typeof uploadPart & {
      _handler: (ctx: typeof refusing, request: Request) => Promise<Response>;
    };
    const response = await _handler(
      refusing,
      new Request("https://part-uploads.test/upload-part", { body: "x", method: "POST" })
    );
    expect([response.status, await response.json()]).toEqual([401, { error: "UNAUTHORIZED" }]);
  });

  test("answers the same for another person's upload as for none", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(10);
    const { uploadId } = await opened(t, await claimFor(expenseId, bytes));
    const other = as(t, "other");
    const gone = await newExpense(t);
    const answers = await Promise.all([
      send(other, uploadId, 0, bytes),
      send(other, uploadId, 7, bytesOf(3)),
      send(other, "nothing", 0, bytes),
      send(other, gone, 0, bytes),
      send(other, "", 0, bytes),
    ]);
    const notFound = { body: { error: "UPLOAD_NOT_FOUND" }, status: 404 };
    expect(answers).toEqual(answers.map(() => notFound));
    expect(await answerOf(() => finish(t, uploadId, "other"))).toBe("UPLOAD_NOT_FOUND");
    // Not even the person who may change every expense finishes someone else's.
    expect(await answerOf(() => finish(t, uploadId, "director"))).toBe("UPLOAD_NOT_FOUND");
    expect((await stored(t)).parts).toBe(0);
  });

  test("refuses a part that is not of this file, and a body longer than it said", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(UPLOAD_PART_BYTES + 10);
    const { uploadId } = await opened(t, await claimFor(expenseId, bytes));
    const submitter = as(t, "submitter");
    const answers = await Promise.all([
      send(submitter, uploadId, 0, new Uint8Array()),
      send(submitter, uploadId, 1, bytesOf(11)),
      send(submitter, uploadId, 2, new Uint8Array()),
      send(submitter, uploadId, "1.5", bytesOf(10)),
      send(submitter, uploadId, "", bytesOf(10)),
      send(submitter, uploadId, 0, bytesOf(MAX_PART_BODY_BYTES + 1)),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([400, 400, 400, 400, 400, 413]);
    expect((await stored(t)).parts).toBe(0);
  });

  test("puts neither the file's name nor the token in the log", async () => {
    const { expenseId, t } = await seed();
    const bytes = bytesOf(10);
    const { uploadId } = await opened(t, await claimFor(expenseId, bytes));
    const logged: unknown[] = [];
    const spies = (["error", "warn", "log", "info"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...line) => logged.push(...line))
    );
    // A stored part that cannot be read as one makes the server itself fail.
    await t.run(async (ctx) => {
      const row = { bytes: bytes.buffer, partIndex: 0, uploadId };
      await ctx.db.insert("partUploadParts", row);
      await ctx.db.insert("partUploadParts", row);
    });
    const answer = await send(as(t, "submitter"), uploadId, 0, bytes, {
      Authorization: "Bearer synthetic-token",
    });
    for (const spy of spies) {
      spy.mockRestore();
    }
    expect(answer).toEqual({ body: { error: "TRY_AGAIN" }, status: 503 });
    expect(logged).toEqual(["An upload part could not be stored."]);
  });
});
