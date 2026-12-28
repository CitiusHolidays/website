import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

/** A file sent with the Query or Proposal form shows in two places: the list row and Commercial Files. */

const ISSUER = "https://commercial-file-rows.test";
const onePage = { paginationOpts: { cursor: null, numItems: 50 } };

async function harness() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const actor = (subject: string) =>
    t.withIdentity({ issuer: ISSUER, subject, tokenIdentifier: `${ISSUER}|${subject}` });
  const staff = async (subject: string, role: "Admin" | "Contracting" | "Sales") =>
    await t.run(
      async (ctx) =>
        await ctx.db.insert("staffUsers", {
          active: true,
          authUserId: `${ISSUER}|${subject}`,
          createdAt: 1,
          email: `${subject}@example.test`,
          emailNormalized: `${subject}@example.test`,
          name: subject,
          roles: [role],
          updatedAt: 1,
        })
    );
  await staff("admin", "Admin");
  const query = await actor("admin").mutation(api.crm.queries.create, {
    clientName: "Synthetic client",
    contractingStaffId: await staff("contracting", "Contracting"),
    paxCount: 10,
    queryType: "MICE",
    salesOwnerStaffId: await staff("sales", "Sales"),
    travelType: "Domestic Travel",
  });
  const proposal = await actor("contracting").mutation(api.crm.proposals.create, {
    airfarePerPax: 1,
    landCostPerPax: 1,
    queryIds: [query.id],
    sellingPrice: 3,
    taxRate: 5,
    visaCostPerPax: 0,
  });
  const file = async (fileName: string, createdBy: string) => ({
    createdBy: `${ISSUER}|${createdBy}`,
    fileName,
    fileSize: 1,
    mimeType: "application/pdf",
    storageId: await t.run(async (ctx) => await ctx.storage.store(new Blob([fileName]))),
  });
  // SAFETY: the query's own create mutation returned this id.
  const queryId = query.id as Id<"queries">;
  // SAFETY: the proposal's own create mutation returned this id.
  const proposalId = proposal.id as Id<"proposals">;
  await t.mutation(internal.crm.queryAttachments.saveAttachment, {
    ...(await file("Brief.pdf", "sales")),
    queryId,
  });
  await t.mutation(internal.crm.proposalAttachments.saveAttachment, {
    ...(await file("Costing.pdf", "contracting")),
    proposalId,
  });

  const files = async () =>
    (
      await actor("admin").query(api.crm.commercialFiles.listForEntryPoint, {
        entityId: String(queryId),
        entryPoint: "query",
      })
    ).items;
  /** What each list row counts, names and can open. */
  const rows = async () => {
    const [proposalRow] = (await actor("contracting").query(api.crm.proposals.listPage, onePage))
      .page;
    const [queryRow] = (await actor("sales").query(api.crm.queries.listPage, onePage)).page;
    const [costing] = proposalRow?.attachments ?? [];
    const [brief] = queryRow?.attachments ?? [];
    return {
      proposal: {
        count: proposalRow?.attachmentCount,
        file: costing?.fileName,
        opens: Boolean(
          costing &&
            (await actor("contracting").query(api.crm.proposalAttachments.getAttachmentRecord, {
              attachmentId: costing.id,
            }))
        ),
      },
      query: {
        count: queryRow?.attachmentCount,
        file: brief?.fileName,
        opens: Boolean(
          brief &&
            (await actor("sales").query(api.crm.queryAttachments.getAttachmentRecord, {
              attachmentId: brief.id,
            }))
        ),
      },
    };
  };
  return { actor, files, rows };
}

const SHOWN = {
  proposal: { count: 1, file: "Costing.pdf", opens: true },
  query: { count: 1, file: "Brief.pdf", opens: true },
};

describe("files sent with a Query or Proposal", () => {
  test("a note leaves the link on the list row working, and is kept when the file is deleted", async () => {
    const { actor, files, rows } = await harness();
    expect(await rows()).toEqual(SHOWN);
    for (const { id } of await files()) {
      await actor("admin").mutation(api.crm.commercialFiles.updateNote, {
        fileId: id,
        note: " Final ",
      });
    }
    expect(await rows()).toEqual(SHOWN);
    const noted = await files();
    expect(noted.map(({ fileName, note }) => [fileName, note]).sort()).toEqual([
      ["Brief.pdf", "Final"],
      ["Costing.pdf", "Final"],
    ]);

    const [first] = noted;
    await actor("admin").mutation(api.crm.commercialFiles.deleteFile, {
      fileId: String(first?.id),
    });
    const { items } = await actor("admin").query(api.crm.commercialFiles.listForEntryPoint, {
      entityId: String(first?.sourceId),
      entryPoint: first?.sourceType ?? "query",
      includeDeleted: true,
    });
    expect(items.find(({ lifecycle }) => lifecycle === "deleted")).toMatchObject({
      fileName: first?.fileName,
      note: "Final",
    });
  });

  test("a file deleted in Commercial Files leaves the list row too", async () => {
    const { actor, files, rows } = await harness();
    for (const { id } of await files()) {
      await actor("admin").mutation(api.crm.commercialFiles.deleteFile, { fileId: id });
    }
    expect(await files()).toEqual([]);
    const gone = { count: 0, file: undefined, opens: false };
    expect(await rows()).toEqual({ proposal: gone, query: gone });
  });

  test("only who manages the file can write its note", async () => {
    const { actor, files } = await harness();
    const costing = (await files()).find(({ fileName }) => fileName === "Costing.pdf");
    await expect(
      actor("sales").mutation(api.crm.commercialFiles.updateNote, {
        fileId: String(costing?.id),
        note: "Mine",
      })
    ).rejects.toThrow("FORBIDDEN");
  });
});
