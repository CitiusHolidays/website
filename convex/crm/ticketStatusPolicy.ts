import { isCounted } from "./figureLists";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { type E2eOwnershipActor, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { publishWorkNotification } from "./lib/notifications";
import { assertIssuedTicketFits, countIssuedTickets } from "./pnrSeatRules";

type TicketStatus = Doc<"tickets">["ticketStatus"];

/**
 * Which ticket speaks for a traveller with several: the one that needs the most work, then a
 * valid one, and one they no longer fly on only when they hold nothing else.
 */
const TRAVELLER_STATUS_ORDER = [
  "Reissue Required",
  "Name Change Required",
  "Pending Issue",
  "Issued",
  "Refund Pending",
  "Cancelled",
  "Refunded",
] as const satisfies readonly TicketStatus[];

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
    if (delta > 0) {
      await assertIssuedTicketFits(ctx, pnr);
    }
    await ctx.db.patch("pnrs", pnrId, {
      issuedSeats: Math.max((pnr.issuedSeats ?? 0) + delta, 0),
      updatedAt: now,
    });
    await scheduleCrmMetricSync(ctx, "pnrs", String(pnrId));
  }
}

/** Counts a PNR's issued tickets again and saves the number, for a sheet that brings several. */
export async function recountIssuedSeats(
  ctx: MutationCtx,
  pnrId: Id<"pnrs">,
  now: number,
  actor: E2eOwnershipActor
) {
  const issued = await countIssuedTickets(ctx, pnrId);
  await patchWithE2eOwnership(ctx, "pnrs", pnrId, { issuedSeats: issued, updatedAt: now }, actor);
  return issued;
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

/** Sets each traveller's ticket status from the tickets they hold now. Call it after the write. */
export async function syncTravellerTicketStatus(
  ctx: MutationCtx,
  travellerIds: (Id<"travellers"> | undefined)[],
  now: number,
  actor?: E2eOwnershipActor
) {
  await Promise.all(
    [...new Set(travellerIds)].map(async (travellerId) => {
      if (!(travellerId && (await ctx.db.get("travellers", travellerId)))) {
        return;
      }
      const tickets = await ctx.db
        .query("tickets")
        .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
        .collect();
      const held = new Set(tickets.map(({ ticketStatus }) => ticketStatus));
      await patchWithE2eOwnership(
        ctx,
        "travellers",
        travellerId,
        {
          ticketStatus:
            TRAVELLER_STATUS_ORDER.find((status) => held.has(status)) ?? "Pending Issue",
          updatedAt: now,
        },
        actor
      );
      await scheduleCrmMetricSync(ctx, "travellers", String(travellerId), actor);
    })
  );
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
    previousTravellerId,
    travellerId,
  }: {
    effectivePnrId?: Id<"pnrs">;
    entityId: Id<"tickets">;
    jobCode: string;
    nextStatus: TicketStatus;
    now: number;
    previousPnrId?: Id<"pnrs">;
    previousStatus?: TicketStatus;
    previousTravellerId?: Id<"travellers">;
    travellerId?: Id<"travellers">;
  }
) {
  await syncTravellerTicketStatus(ctx, [previousTravellerId, travellerId], now);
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
