import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { assertAnyPermission, isAllowed } from "./actionGates";
import { PERMISSIONS, type PortalAccess } from "./lib";
import { assertInvoiceHasNoLinkMoney } from "./paymentLinkGuards";
import { assertInGroup, requireWritableJob } from "./tourManagerGroupScope";

/** What staff may do with an invoice. It names no group: it bills the whole trip. */
export async function assertMayEditInvoice(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  invoice: Doc<"invoices">
) {
  assertAnyPermission(access, [PERMISSIONS.MANAGE_FINANCE]);
  const { scope } = await requireWritableJob(ctx, access, invoice.jobCardId);
  assertInGroup(scope, {});
}

export async function assertMayDeleteInvoice(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  invoice: Doc<"invoices">
) {
  await assertMayEditInvoice(ctx, access, invoice);
  await assertInvoiceHasNoLinkMoney(ctx, invoice._id);
}

export const invoiceActionFlagFields = { canDelete: v.boolean(), canEdit: v.boolean() };

export async function invoiceActionFlags(
  ctx: QueryCtx,
  access: PortalAccess,
  invoice: Doc<"invoices">
) {
  const [canDelete, canEdit] = await Promise.all([
    isAllowed(() => assertMayDeleteInvoice(ctx, access, invoice)),
    isAllowed(() => assertMayEditInvoice(ctx, access, invoice)),
  ]);
  return { canDelete, canEdit };
}
