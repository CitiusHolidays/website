import { ConvexError, v } from "convex/values";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { listE2eStaffProfileSeeds } from "./e2eStaffProfiles";
import { isStaffRole } from "./lib";
import { assertE2eSecret } from "./lib/e2eAuth";
import { addFile, NO_COUNTS } from "./tripPassportState";

const upsertResultValidator = v.object({
  created: v.boolean(),
  email: v.string(),
  key: v.string(),
  staffId: v.id("staffUsers"),
});

function sanitizeRoles(roles: string[]) {
  const clean = Array.from(new Set(roles.filter(isStaffRole)));
  if (clean.length === 0) {
    throw new ConvexError("At least one valid role is required");
  }
  return clean;
}

async function upsertStaffProfileRow(
  ctx: MutationCtx,
  args: {
    email: string;
    emailNormalized: string;
    key: string;
    name: string;
    roles: string[];
  }
) {
  const roles = sanitizeRoles(args.roles);
  const now = Date.now();
  const existing = await ctx.db
    .query("staffUsers")
    .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", args.emailNormalized))
    .unique();

  if (existing) {
    await ctx.db.patch("staffUsers", existing._id, {
      active: true,
      email: args.email,
      emailNormalized: args.emailNormalized,
      name: args.name,
      pendingPasswordSetup: false,
      roles,
      updatedAt: now,
    });
    return {
      created: false,
      email: args.email,
      key: args.key,
      staffId: existing._id,
    };
  }

  const staffId = await ctx.db.insert("staffUsers", {
    active: true,
    createdAt: now,
    email: args.email,
    emailNormalized: args.emailNormalized,
    employmentStatus: "Confirmed",
    name: args.name,
    pendingPasswordSetup: false,
    roles,
    updatedAt: now,
  });

  return {
    created: true,
    email: args.email,
    key: args.key,
    staffId,
  };
}

export const upsertStaffProfile = internalMutation({
  args: {
    email: v.string(),
    emailNormalized: v.string(),
    key: v.string(),
    name: v.string(),
    roles: v.array(v.string()),
  },
  handler: async (ctx, args) => upsertStaffProfileRow(ctx, args),
  returns: upsertResultValidator,
});

/** One made-up passport of a trip that waits for a person, as if it had been read from the folder. */
export const addWaitingPassport = internalMutation({
  args: { givenNames: v.string(), jobCardId: v.id("jobCards"), surname: v.string() },
  handler: async (ctx, { jobCardId, ...names }) => {
    assertE2eSecret();
    const operations = listE2eStaffProfileSeeds().find(({ key }) => key === "operations");
    const staff = await ctx.db
      .query("staffUsers")
      .withIndex("by_emailNormalized", (q) =>
        q.eq("emailNormalized", operations?.emailNormalized ?? "")
      )
      .unique();
    if (!staff) {
      throw new ConvexError("E2E staff profiles must be provisioned first");
    }
    const now = Date.now();
    const dropId = await ctx.db.insert("tripPassportDrops", {
      arrived: 1,
      counts: NO_COUNTS,
      createdAt: now,
      createdBy: staff._id,
      expected: 1,
      jobCardId,
      lastActivityAt: now,
    });
    return await addFile(ctx, {
      ...names,
      actorStaffId: staff._id,
      dropId,
      inDrive: true,
      jobCardId,
      mimeType: "image/jpeg",
      reason: "one_name_only",
      size: 1,
      status: "waiting",
    });
  },
  returns: v.id("tripPassportFiles"),
});

export const seedStaffProfiles = internalMutation({
  args: {},
  handler: async (ctx) => {
    assertE2eSecret();
    const results: Awaited<ReturnType<typeof upsertStaffProfileRow>>[] = [];
    for (const profile of listE2eStaffProfileSeeds()) {
      // biome-ignore lint/performance/noAwaitInLoops: profile writes remain sequential for deterministic provisioning
      results.push(await upsertStaffProfileRow(ctx, profile));
    }
    const byKey = new Map(results.map((result) => [result.key, result.staffId]));
    const hrId = byKey.get("hr");
    const leaveHeadId = byKey.get("leave-head");
    if (hrId && leaveHeadId) {
      await ctx.db.patch("staffUsers", hrId, {
        leaveHeadApproverId: leaveHeadId,
        leaveHrCopyStaffId: hrId,
        updatedAt: Date.now(),
      });
    }
    // Without a reporting manager nobody but a Director can submit an expense.
    const financeId = byKey.get("finance");
    const directorId = byKey.get("admin");
    if (financeId && directorId) {
      await ctx.db.patch("staffUsers", financeId, {
        reportingManagerStaffId: directorId,
        updatedAt: Date.now(),
      });
    }
    return results;
  },
  returns: v.array(upsertResultValidator),
});
