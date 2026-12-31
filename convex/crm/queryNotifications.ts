import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { finalOrderOutcome } from "./contractingPipelinePolicy";
import { queryRequiresTicketingWork } from "./jobCardNotifications";
import {
  type PortalAccess,
  publishWorkflowNotification,
  type WorkflowNotificationPlan,
} from "./lib";
import { notifyStaffInApp, publishWorkNotification } from "./lib/notifications";
import {
  type buildQueryStatusNotificationPlan,
  describeTripDetailsChange,
  SCOPE_NOT_SET,
} from "./queryStatusPolicy";
import { requiresTicketingSpocAssignment } from "./ticketingIntakePolicy";

const OPS_START_ROLES = ["Contracting Head", "Operations Head", "Head of Ticketing"] as const;

type NotificationCtx = MutationCtx;

export function isJobCardCreatorNotificationTarget(staff: { active?: boolean; roles?: string[] }) {
  return Boolean(
    staff.active && staff.roles?.some((role) => ["Accounts", "Accounts Head"].includes(role))
  );
}

export function queryAssignmentHeadRoles(query: {
  ticketingOwnerId?: string;
  ticketingScope?: string;
}) {
  const roles = ["Contracting Head", "Operations Head"];
  if (query.ticketingOwnerId || (query.ticketingScope && query.ticketingScope !== "Not required")) {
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

function staffWithRoles(staff: Doc<"staffUsers">[], roles: readonly string[]): string[] {
  const wanted = new Set(roles);
  return staff
    .filter((member) => member.active && member.roles.some((role) => wanted.has(role)))
    .map(({ _id }) => _id);
}

type StatusNotificationPlan = ReturnType<typeof buildQueryStatusNotificationPlan>;

/**
 * New dates typed into a Query: a bell for everybody the Sales Decision of the same name would tell.
 * Each hears once, by the first part they hold, SPOC before head, and whoever made the change does not.
 */
export async function tellEachPersonOnce(
  ctx: NotificationCtx,
  access: Pick<PortalAccess, "staffId">,
  plan: StatusNotificationPlan,
  queryId: Id<"queries">
) {
  const staff = await ctx.db.query("staffUsers").collect();
  const parts = [
    ...plan.ownerNotifications.map(({ ownerId, ...notice }) => ({
      ...notice,
      staffIds: [ownerId],
    })),
    ...plan.roleNotifications.map(({ roles, ...notice }) => ({
      ...notice,
      staffIds: staffWithRoles(staff, roles),
    })),
  ];
  const told = new Set<string>();
  const notices = parts.map(({ body, staffIds, title }) => {
    const waiting = staffIds.filter((staffId) => !told.has(staffId));
    for (const staffId of waiting) {
      told.add(staffId);
    }
    return { body, title, waiting };
  });
  await Promise.all(
    notices.map(({ body, title, waiting }) =>
      notifyStaffInApp(ctx, access, waiting, {
        body,
        entityId: queryId,
        entityType: "query",
        title,
      })
    )
  );
}

/** Tells the roles and SPOCs that a Sales Decision concerns. */
export async function publishQueryStatusNotifications(
  ctx: NotificationCtx,
  plan: StatusNotificationPlan,
  queryId: Id<"queries">
) {
  const entity = { entityId: queryId, entityType: "query" as const };
  await Promise.all([
    ...plan.roleNotifications.map((notification) =>
      publishWorkflowNotification(ctx, {
        bellTargets: { kind: "roles", roles: notification.roles },
        content: { body: notification.body, title: notification.title, ...entity },
        emailTargets:
          notification.emailRoles?.length === 0
            ? { kind: "none" }
            : { kind: "roles", roles: notification.emailRoles ?? notification.roles },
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

const TRIP_CHANGED = "Travel dates or destination changed";

type TripDetailsEdit = Parameters<typeof describeTripDetailsChange>[1];

/** Tells the people assigned, in the app, about new dates or a new destination. */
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
  await notifyStaffInApp(ctx, access, assigned, {
    body: `${record.code} was changed by ${access.name}. ${describeTripDetailsChange(record, edit)}`,
    entityId: record.entityId,
    entityType: record.entityType,
    title: TRIP_CHANGED,
  });
}

/**
 * Sales can confirm with other dates than the ones everybody has been working with. Whoever hears of
 * the confirmation gets these in the app beside it.
 */
export async function notifyConfirmedTripChange(
  ctx: NotificationCtx,
  access: PortalAccess,
  query: Doc<"queries">,
  edit: TripDetailsEdit
) {
  const staff = await ctx.db.query("staffUsers").collect();
  const heads = OPS_START_ROLES.filter(
    (role) => role !== "Head of Ticketing" || query.ticketingScope !== "Not required"
  );
  await notifyStaffInApp(
    ctx,
    access,
    [
      query.contractingOwnerId,
      query.ticketingScope === "Not required" ? undefined : query.ticketingOwnerId,
      ...staffWithRoles(staff, heads),
      ...staff.filter(isJobCardCreatorNotificationTarget).map(({ _id }) => _id),
    ],
    {
      body: `${query.queryCode} was confirmed with a change by ${access.name}. ${describeTripDetailsChange(query, edit)}`,
      entityId: query._id,
      entityType: "query",
      title: TRIP_CHANGED,
    }
  );
}

/** The trip may be prepared already: its Operations SPOC, or the heads while there is no Job Card. */
async function notifyOperationsOfTripChange(
  ctx: NotificationCtx,
  access: PortalAccess,
  alreadyTold: (string | undefined)[],
  query: Doc<"queries">,
  edit: TripDetailsEdit
) {
  const job = await ctx.db
    .query("jobCards")
    .withIndex("by_queryId", (q) => q.eq("queryId", query._id))
    .first();
  const change = `was changed by ${access.name}. ${describeTripDetailsChange(query, edit)}`;
  const notTold = (staffId: string | undefined) => !alreadyTold.includes(staffId);
  if (job?.operationsOwnerId) {
    await notifyStaffInApp(ctx, access, [job.operationsOwnerId].filter(notTold), {
      body: `${query.queryCode}, the query of ${job.jobCode}, ${change}`,
      entityId: job._id,
      entityType: "jobCard",
      title: TRIP_CHANGED,
    });
    return;
  }
  const heads = staffWithRoles(await ctx.db.query("staffUsers").collect(), ["Operations Head"]);
  await notifyStaffInApp(ctx, access, heads.filter(notTold), {
    body: `${query.queryCode} ${change}`,
    entityId: query._id,
    entityType: "query",
    title: TRIP_CHANGED,
  });
}

/** For a Query on which the change restarts no work: not begun yet, or already decided. */
export async function notifyQueryTripChange(
  ctx: NotificationCtx,
  access: PortalAccess,
  query: Doc<"queries">,
  edit: TripDetailsEdit
) {
  const assigned = [
    query.contractingOwnerId,
    queryRequiresTicketingWork(query) ? query.ticketingOwnerId : undefined,
    query.jobCardCreatorStaffId,
  ];
  if (finalOrderOutcome(query) === "Order Confirmed") {
    await notifyOperationsOfTripChange(ctx, access, assigned, query, edit);
  }
  await notifyAssignedOfTripChange(
    ctx,
    access,
    assigned,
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
  await notifyStaffInApp(
    ctx,
    access,
    [
      query.contractingOwnerId,
      queryRequiresTicketingWork(query) ? query.ticketingOwnerId : undefined,
    ],
    {
      body: `${query.queryCode} was changed by ${access.name}. Pax: ${query.paxCount || "Not set"} → ${paxCount}.`,
      entityId: query._id,
      entityType: "query",
      title: "Number of travellers changed",
    }
  );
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

export async function notifyTicketingHeadOnQueryIntake(
  ctx: NotificationCtx,
  query: {
    queryCode: string;
    ticketingScope?: string;
  },
  queryId: Id<"queries">
) {
  if (!requiresTicketingSpocAssignment(query.ticketingScope)) {
    return;
  }
  await publishWorkflowNotification(ctx, {
    bellTargets: { kind: "roles", roles: ["Head of Ticketing"] },
    content: {
      body: `${query.queryCode} was raised by Sales with Ticketing Scope ${query.ticketingScope}. Assign a Ticketing SPOC before proposal work completes.`,
      entityId: queryId,
      entityType: "query",
      title: "Assign Ticketing SPOC",
    },
    emailTargets: { kind: "roles", roles: ["Head of Ticketing"] },
  });
}

/** A blank scope may turn out to need ticketing, so its Head sees the new Query in the app. */
export async function tellTicketingOfBlankScope(
  ctx: NotificationCtx,
  query: { queryCode: string; ticketingScope?: string },
  queryId: Id<"queries">
) {
  if (query.ticketingScope) {
    return;
  }
  await publishWorkflowNotification(ctx, {
    bellTargets: { kind: "roles", roles: ["Head of Ticketing"] },
    content: {
      body: `${query.queryCode} was raised by Sales. ${SCOPE_NOT_SET}`,
      entityId: queryId,
      entityType: "query",
      title: "Query ready for assignment",
    },
    emailTargets: { kind: "none" },
  });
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
