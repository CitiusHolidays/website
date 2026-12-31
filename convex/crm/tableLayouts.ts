import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { mutation, type QueryCtx, query } from "../_generated/server";
import { ALL_ROLES, isStaffRole, PERMISSIONS, staffRoleValidator } from "./lib/rolePolicy";
import { type PortalAccess, requireStaffSession } from "./lib/staffAccess";

/**
 * Columns, their order and the sorting of one table, saved under a name: for oneself, or for a role
 * by those who manage staff. It holds the names of columns and never a filter or a value: the page
 * draws only the columns that the reader has anyway, so a layout can show nobody more.
 */

type Layout = Doc<"portalTableLayouts">;

/** For each person and table, and for each role and table. */
const MAX_LAYOUTS = 20;
const MAX_COLUMNS = 80;
const MAX_ID_LENGTH = 80;
const MAX_NAME_LENGTH = 60;

const sortValidator = v.object({
  columnId: v.string(),
  direction: v.union(v.literal("asc"), v.literal("desc")),
});

const managesShared = (access: PortalAccess) =>
  access.permissions.includes(PERMISSIONS.MANAGE_STAFF);

const canDelete = (access: PortalAccess, layout: Layout) =>
  layout.sharedRole ? managesShared(access) : layout.ownerAuthUserId === access.authUserId;

const ownLayouts = (ctx: QueryCtx, tableId: string, ownerAuthUserId: string) =>
  ctx.db
    .query("portalTableLayouts")
    .withIndex("by_ownerAuthUserId_and_tableId", (q) =>
      q.eq("ownerAuthUserId", ownerAuthUserId).eq("tableId", tableId)
    )
    .take(MAX_LAYOUTS);

const roleLayouts = (ctx: QueryCtx, tableId: string, sharedRole: Layout["sharedRole"]) =>
  ctx.db
    .query("portalTableLayouts")
    .withIndex("by_sharedRole_and_tableId", (q) =>
      q.eq("sharedRole", sharedRole).eq("tableId", tableId)
    )
    .take(MAX_LAYOUTS);

export const listForTable = query({
  args: { tableId: v.string() },
  handler: async (ctx, { tableId }) => {
    const access = await requireStaffSession(ctx);
    const roles = managesShared(access) ? ALL_ROLES : access.roles.filter(isStaffRole);
    const [own, shared] = await Promise.all([
      access.authUserId ? ownLayouts(ctx, tableId, access.authUserId) : [],
      Promise.all([...new Set(roles)].map((role) => roleLayouts(ctx, tableId, role))),
    ]);
    return [...own, ...shared.flat()]
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((layout) => ({
        canDelete: canDelete(access, layout),
        columns: layout.columns,
        hidden: layout.hidden,
        id: layout._id,
        name: layout.name,
        sharedRole: layout.sharedRole ?? null,
        sort: layout.sort ?? null,
      }));
  },
  returns: v.array(
    v.object({
      canDelete: v.boolean(),
      columns: v.array(v.string()),
      hidden: v.array(v.string()),
      id: v.id("portalTableLayouts"),
      name: v.string(),
      sharedRole: v.union(v.null(), staffRoleValidator),
      sort: v.union(v.null(), sortValidator),
    })
  ),
});

function requiredIds(ids: string[], least: number) {
  const unique = [...new Set(ids)];
  if (
    unique.length < least ||
    unique.length > MAX_COLUMNS ||
    unique.some((id) => !id || id.length > MAX_ID_LENGTH)
  ) {
    throw new ConvexError("This layout has no column that can be saved");
  }
  return unique;
}

export const save = mutation({
  args: {
    columns: v.array(v.string()),
    hidden: v.array(v.string()),
    name: v.string(),
    sharedRole: v.optional(staffRoleValidator),
    sort: v.optional(sortValidator),
    tableId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaffSession(ctx);
    const { authUserId } = access;
    if (!authUserId || (args.sharedRole && !managesShared(access))) {
      throw new ConvexError("FORBIDDEN");
    }
    const name = args.name.trim();
    if (!name || name.length > MAX_NAME_LENGTH) {
      throw new ConvexError(`Give the layout a name of up to ${MAX_NAME_LENGTH} characters`);
    }
    const [tableId] = requiredIds([args.tableId], 1);
    const columns = requiredIds(args.columns, 1);
    const saved = new Set(columns);
    const now = Date.now();
    const layout = {
      columns,
      hidden: requiredIds(args.hidden, 0).filter((column) => saved.has(column)),
      name,
      ownerAuthUserId: args.sharedRole ? undefined : authUserId,
      sharedRole: args.sharedRole,
      sort: args.sort && saved.has(args.sort.columnId) ? args.sort : undefined,
      tableId,
      updatedAt: now,
    };
    const beside = args.sharedRole
      ? await roleLayouts(ctx, tableId, args.sharedRole)
      : await ownLayouts(ctx, tableId, authUserId);
    const same = beside.find((row) => row.name.toLowerCase() === name.toLowerCase());
    if (same) {
      await ctx.db.patch("portalTableLayouts", same._id, layout);
      return { id: same._id };
    }
    if (beside.length >= MAX_LAYOUTS) {
      throw new ConvexError(
        `This list already has ${MAX_LAYOUTS} saved layouts. Delete one to make room`
      );
    }
    const id = await ctx.db.insert("portalTableLayouts", {
      ...layout,
      createdAt: now,
      createdBy: authUserId,
    });
    return { id };
  },
  returns: v.object({ id: v.id("portalTableLayouts") }),
});

export const remove = mutation({
  args: { id: v.id("portalTableLayouts") },
  handler: async (ctx, { id }) => {
    const access = await requireStaffSession(ctx);
    const layout = await ctx.db.get("portalTableLayouts", id);
    if (!layout) {
      return null;
    }
    if (!canDelete(access, layout)) {
      throw new ConvexError("FORBIDDEN");
    }
    await ctx.db.delete("portalTableLayouts", id);
    return null;
  },
  returns: v.null(),
});
