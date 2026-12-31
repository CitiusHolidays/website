import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { queryRequiresTicketingWork } from "./jobCardNotifications";
import {
  type PortalAccess,
  publishWorkflowNotification,
  type WorkflowNotificationPlan,
} from "./lib";
import { publishWorkNotification } from "./lib/notifications";
import {
  type buildQueryStatusNotificationPlan,
  describeTripDetailsChange,
} from "./queryStatusPolicy";

const OPS_START_ROLES = ["Contracting Head", "Operations Head", "Head of Ticketing"] as const;

type NotificationCtx = MutationCtx;

export function isJobCardCreatorNotificationTarget(staff: { active?: boolean; roles?: string[] }) {
  return Boolean(
    staff.active && staff.roles?.some((role) => ["Accounts", "Accounts Head"].includes(role))
  );
}

export function queryAssignmentHeadRoles(query: { ticketingScope?: string }) {
  const roles = ["Contracting Head", "Operations Head"];
  if (query.ticketingScope !== "Not required") {
    roles.push("Head of Ticketing");
  }
  return roles;
}

export async function notifyQueryOwner(
  ctx: NotificationCtx,
  ownerId: string | undefined,
  notification: WorkflowNotificationPlan["content"],
  assignmentField?: "contractingOwnerId" | "ticketingOwnerId"
) {
  if (!ownerId) {
    return;
  }
  const staffId = ctx.db.normalizeId("staffUsers", ownerId);
  if (!staffId) {
    return;
  }
  await publishWorkflowNotification(ctx, {
    bellTargets: { kind: "staff", staffIds: [staffId] },
    content: notification,
    emailRecipientPurpose: assignmentField
      ? { field: assignmentField, kind: "assignment" }
      : undefined,
    emailTargets: { kind: "staff", staffIds: [staffId] },
  });
}

/** Tells the roles and SPOCs that a Sales Decision, or an edit with the same effect, concerns. */
export async function publishQueryStatusNotifications(
  ctx: NotificationCtx,
  plan: ReturnType<typeof buildQueryStatusNotificationPlan>,
  queryId: Id<"queries">
) {
  const entity = { entityId: queryId, entityType: "query" as const };
  await Promise.all([
    ...plan.roleNotifications.map((notification) =>
      publishWorkflowNotification(ctx, {
        bellTargets: { kind: "roles", roles: notification.roles },
        content: { body: notification.body, title: notification.title, ...entity },
        emailTargets: { kind: "roles", roles: notification.emailRoles ?? notification.roles },
      })
    ),
    ...plan.ownerNotifications.map((notification) =>
      notifyQueryOwner(
        ctx,
        notification.ownerId,
        { body: notification.body, title: notification.title, ...entity },
        notification.assignmentField
      )
    ),
  ]);
}

type TripDetailsEdit = Parameters<typeof describeTripDetailsChange>[1];

/** Tells the people assigned about new dates or a new destination, except whoever typed them in. */
async function notifyAssignedOfTripChange(
  ctx: NotificationCtx,
  access: Pick<PortalAccess, "name" | "staffId">,
  assigned: (string | undefined)[],
  record: TripDetailsEdit & {
    code: string;
    entityId: Id<"jobCards"> | Id<"queries">;
    entityType: "jobCard" | "query";
  },
  edit: TripDetailsEdit
) {
  await Promise.all(
    Array.from(new Set(assigned), (ownerId) =>
      ownerId === access.staffId
        ? undefined
        : notifyQueryOwner(ctx, ownerId, {
            body: `${record.code} was changed by ${access.name}. ${describeTripDetailsChange(record, edit)}`,
            entityId: record.entityId,
            entityType: record.entityType,
            title: "Travel dates or destination changed",
          })
    )
  );
}

/** For a Query on which the change restarts no work: not begun yet, or already decided. */
export async function notifyQueryTripChange(
  ctx: NotificationCtx,
  access: PortalAccess,
  query: Doc<"queries">,
  edit: TripDetailsEdit
) {
  await notifyAssignedOfTripChange(
    ctx,
    access,
    [
      query.contractingOwnerId,
      queryRequiresTicketingWork(query) ? query.ticketingOwnerId : undefined,
      query.jobCardCreatorStaffId,
    ],
    {
      code: query.queryCode,
      destination: query.destination,
      entityId: query._id,
      entityType: "query",
      travelEndDate: query.travelEndDate,
      travelStartDate: query.travelStartDate,
    },
    edit
  );
}

/** A price is worked out per head count, so who priced the old one hears of the new one in the app. */
export async function notifyQueryPaxChange(
  ctx: NotificationCtx,
  access: PortalAccess,
  query: Doc<"queries">,
  paxCount: number
) {
  const assigned = [
    query.contractingOwnerId,
    queryRequiresTicketingWork(query) ? query.ticketingOwnerId : undefined,
  ].flatMap((ownerId) => {
    const staffId = ownerId ? ctx.db.normalizeId("staffUsers", ownerId) : null;
    return staffId && staffId !== access.staffId ? [staffId] : [];
  });
  if (assigned.length === 0) {
    return;
  }
  await publishWorkflowNotification(ctx, {
    bellTargets: { kind: "staff", staffIds: [...new Set(assigned)] },
    content: {
      body: `${query.queryCode} was changed by ${access.name}. Pax: ${query.paxCount || "Not set"} → ${paxCount}.`,
      entityId: query._id,
      entityType: "query",
      title: "Number of travellers changed",
    },
    emailTargets: { kind: "none" },
  });
}

export async function notifyJobCardTripChange(
  ctx: NotificationCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  edit: TripDetailsEdit
) {
  await notifyAssignedOfTripChange(
    ctx,
    access,
    [job.contractingOwnerId, job.ticketingOwnerId, job.operationsOwnerId],
    {
      code: job.jobCode,
      destination: job.destination,
      entityId: job._id,
      entityType: "jobCard",
      travelEndDate: job.travelEndDate,
      travelStartDate: job.travelStartDate,
    },
    edit
  );
}

export async function notifyOrderConfirmedWorkflow(
  ctx: NotificationCtx,
  query: {
    queryCode: string;
    contractingOwnerId?: string;
    ticketingOwnerId?: string;
    ticketingScope?: string;
  },
  queryId: Id<"queries">
) {
  const entity = { entityId: queryId, entityType: "query" as const };
  const roles = OPS_START_ROLES.filter(
    (role) => role !== "Head of Ticketing" || query.ticketingScope !== "Not required"
  );
  await Promise.all([
    publishWorkflowNotification(ctx, {
      bellTargets: { kind: "roles", roles: [...roles] },
      content: {
        body: `${query.queryCode} was confirmed by Sales. Accounts will open a Job Card; contracting, operations, and ticketing can begin traveller master, tickets, passport, visa, and tour manager work.`,
        title: "Order confirmed — prepare operations",
        ...entity,
      },
      emailTargets: { kind: "roles", roles: [...roles] },
    }),
    notifyQueryOwner(ctx, query.contractingOwnerId, {
      body: `${query.queryCode} was confirmed. Prepare revised costing if needed and coordinate operations once the Job Card opens.`,
      title: "Order confirmed on your query",
      ...entity,
    }),
    notifyQueryOwner(
      ctx,
      query.ticketingScope === "Not required" ? undefined : query.ticketingOwnerId,
      {
        body: `${query.queryCode} was confirmed. Prepare ticketing once the Job Card opens.`,
        title: "Order confirmed on your query",
        ...entity,
      }
    ),
  ]);
}

export async function notifyJobCardCreators(
  ctx: NotificationCtx,
  query: { queryCode: string },
  queryId: Id<"queries">
) {
  const staffRows = await ctx.db.query("staffUsers").collect();
  const notifications: Promise<unknown>[] = [];
  for (const staff of staffRows) {
    if (!isJobCardCreatorNotificationTarget(staff)) {
      continue;
    }
    notifications.push(
      publishWorkflowNotification(ctx, {
        bellTargets: { kind: "staff", staffIds: [staff._id] },
        content: {
          body: `${query.queryCode} is confirmed. Create the Job Card in Accounts.`,
          entityId: queryId,
          entityType: "query",
          title: "Order confirmed — open Job Card",
        },
        emailTargets: { kind: "staff", staffIds: [staff._id] },
      })
    );
  }
  await Promise.all(notifications);
}

export async function notifyQueryAssignmentHeads(
  ctx: NotificationCtx,
  _query: { ticketingOwnerId?: string; ticketingScope?: string },
  notification: WorkflowNotificationPlan["content"]
) {
  await publishWorkNotification(ctx, "query_intake", notification);
}

export const SCOPE_NOT_SET = "Ticketing Scope is not set.";
const INTAKE_TITLE = "Query ready for assignment";

/** Tells the heads about a new Query. Ticketing hears of a blank scope too, and that it is blank. */
export async function notifyQueryIntake(
  ctx: NotificationCtx,
  queryCode: string,
  queryId: Id<"queries">
) {
  await publishWorkNotification(ctx, "query_intake", {
    body: `${queryCode} was raised by Sales. Review and assign contracting and ticketing teams. ${SCOPE_NOT_SET}`,
    entityId: queryId,
    entityType: "query",
    title: INTAKE_TITLE,
  });
}

/** Whether the intake notice already asked the Head of Ticketing for a SPOC, before there was a scope. */
export async function ticketingWasAskedAtIntake(ctx: NotificationCtx, queryId: Id<"queries">) {
  const notices = await ctx.db
    .query("notifications")
    .withIndex("by_entity", (q) => q.eq("entityType", "query").eq("entityId", String(queryId)))
    .take(100);
  return notices.some(
    (notice) => notice.title === INTAKE_TITLE && notice.body.endsWith(SCOPE_NOT_SET)
  );
}

export async function notifyAssignedQueryOwners(
  ctx: NotificationCtx,
  query: { queryCode: string; contractingOwnerId?: string; ticketingOwnerId?: string },
  queryId: Id<"queries">
) {
  const notifications: Promise<unknown>[] = [];
  if (query.contractingOwnerId) {
    notifications.push(
      notifyQueryOwner(
        ctx,
        query.contractingOwnerId,
        {
          body: `${query.queryCode} was submitted by Sales and is ready for contracting proposal work.`,
          entityId: queryId,
          entityType: "query",
          title: "Query submitted for proposal work",
        },
        "contractingOwnerId"
      )
    );
  }
  if (query.ticketingOwnerId) {
    notifications.push(
      notifyQueryOwner(
        ctx,
        query.ticketingOwnerId,
        {
          body: `${query.queryCode} was submitted by Sales and is ready for ticketing inputs.`,
          entityId: queryId,
          entityType: "query",
          title: "Query submitted for ticketing inputs",
        },
        "ticketingOwnerId"
      )
    );
  }
  await Promise.all(notifications);
}
