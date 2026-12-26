import { isCounted } from "./figureLists";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { publishWorkNotification } from "./lib/notifications";

type TicketStatus = Doc<"tickets">["ticketStatus"];

const TICKET_ACTION_NOTIFICATION_STATUSES = ["Name Change Required", "Reissue Required"] as const;

export function isTicketAttentionStatus(status: string) {
  return isCounted("ticketsAttention", { ticketStatus: status });
}

export async function notifyTicketAttentionIfNeeded(
  ctx: MutationCtx,
  ticketStatus: TicketStatus,
  jobCode: string,
  entityId: Id<"tickets">
) {
  if (TICKET_ACTION_NOTIFICATION_STATUSES.some((candidate) => candidate === ticketStatus)) {
    await publishWorkNotification(ctx, "ticket_attention", {
      body: `A ticket in ${jobCode} requires ${ticketStatus === "Name Change Required" ? "a name change" : "a reissue"}.`,
      entityId,
      entityType: "ticket",
      title: "Ticketing action needed",
    });
  }
}

async function adjustPnrIssuedSeats(
  ctx: MutationCtx,
  pnrId: Id<"pnrs">,
  delta: number,
  now: number
) {
  const pnr = await ctx.db.get("pnrs", pnrId);
  if (pnr) {
    await ctx.db.patch("pnrs", pnrId, {
      issuedSeats: Math.max((pnr.issuedSeats ?? 0) + delta, 0),
      updatedAt: now,
    });
    await scheduleCrmMetricSync(ctx, "pnrs", String(pnrId));
  }
}

/** Frees the seats of tickets deleted together. Each PNR is written once, for all of its tickets. */
export async function releaseIssuedSeats(
  ctx: MutationCtx,
  tickets: Pick<Doc<"tickets">, "pnrId" | "ticketStatus">[],
  now: number
) {
  const issuedByPnr = new Map<Id<"pnrs">, number>();
  for (const { pnrId, ticketStatus } of tickets) {
    if (pnrId && ticketStatus === "Issued") {
      issuedByPnr.set(pnrId, (issuedByPnr.get(pnrId) ?? 0) + 1);
    }
  }
  await Promise.all(
    [...issuedByPnr].map(([pnrId, issued]) => adjustPnrIssuedSeats(ctx, pnrId, -issued, now))
  );
}

export async function adjustPnrIssuedSeatsOnStatusChange(
  ctx: MutationCtx,
  {
    effectivePnrId,
    now,
    previousPnrId,
    wasIssued,
    willBeIssued,
  }: {
    effectivePnrId?: Id<"pnrs">;
    now: number;
    previousPnrId?: Id<"pnrs">;
    wasIssued: boolean;
    willBeIssued: boolean;
  }
) {
  if (previousPnrId !== effectivePnrId) {
    if (previousPnrId && wasIssued) {
      await adjustPnrIssuedSeats(ctx, previousPnrId, -1, now);
    }
    if (effectivePnrId && willBeIssued) {
      await adjustPnrIssuedSeats(ctx, effectivePnrId, 1, now);
    }
    return;
  }

  if (effectivePnrId && wasIssued !== willBeIssued) {
    await adjustPnrIssuedSeats(ctx, effectivePnrId, willBeIssued ? 1 : -1, now);
  }
}

export async function syncTravellerTicketStatus(
  ctx: MutationCtx,
  travellerId: Id<"travellers"> | undefined,
  ticketStatus: TicketStatus,
  now: number
) {
  if (travellerId) {
    await ctx.db.patch("travellers", travellerId, {
      ticketStatus,
      updatedAt: now,
    });
    await scheduleCrmMetricSync(ctx, "travellers", String(travellerId));
  }
}

export async function applyTicketStatusTransitionEffects(
  ctx: MutationCtx,
  {
    effectivePnrId,
    entityId,
    jobCode,
    nextStatus,
    now,
    previousPnrId,
    previousStatus,
    travellerId,
  }: {
    effectivePnrId?: Id<"pnrs">;
    entityId: Id<"tickets">;
    jobCode: string;
    nextStatus: TicketStatus;
    now: number;
    previousPnrId?: Id<"pnrs">;
    previousStatus?: TicketStatus;
    travellerId?: Id<"travellers">;
  }
) {
  await syncTravellerTicketStatus(ctx, travellerId, nextStatus, now);
  await adjustPnrIssuedSeatsOnStatusChange(ctx, {
    effectivePnrId,
    now,
    previousPnrId,
    wasIssued: previousStatus === "Issued",
    willBeIssued: nextStatus === "Issued",
  });
  if (previousStatus !== nextStatus) {
    await notifyTicketAttentionIfNeeded(ctx, nextStatus, jobCode, entityId);
  }
}

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
