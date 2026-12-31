import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { finalOrderOutcome } from "./contractingPipelinePolicy";
import { queryRequiresTicketingWork } from "./jobCardNotifications";
import {
  type PortalAccess,
  publishWorkflowNotification,
  type WorkflowNotificationPlan,
} from "./lib";
import {
  expandNotificationEmailRoles,
  isWorkflowRoleEmailRecipient,
  notifyStaffInApp,
  publishWorkNotification,
} from "./lib/notifications";
import {
  type buildQueryStatusNotificationPlan,
  describeTripDetailsChange,
  SCOPE_NOT_SET,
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

type StatusNotificationPlan = ReturnType<typeof buildQueryStatusNotificationPlan>;

/**
 * New dates, or an order lost: each person hears once, by the first part they hold, SPOC before head,
 * and whoever made the change does not hear of it.
 */
export async function tellEachPersonOnce(
  ctx: NotificationCtx,
  access: Pick<PortalAccess, "staffId">,
  plan: StatusNotificationPlan,
  queryId: Id<"queries">
) {
  const entity = { entityId: queryId, entityType: "query" as const };
  const told = new Set<string>(access.staffId ? [access.staffId] : []);
  const owners = plan.ownerNotifications.filter(({ ownerId }) => {
    const isNew = !told.has(ownerId);
    told.add(ownerId);
    return isNew;
  });
  const staff = (await ctx.db.query("staffUsers").collect()).filter(({ active }) => active);
  const heads = plan.roleNotifications.map(({ body, emailRoles, roles, title }) => {
    const alertRoles = emailRoles ?? roles;
    const waiting = staff.filter(({ _id }) => !told.has(_id));
    const bells = waiting.filter((member) => member.roles.some((role) => roles.includes(role)));
    const emails =
      alertRoles.length > 0
        ? waiting.filter((member) => isWorkflowRoleEmailRecipient(member, alertRoles))
        : [];
    for (const { _id } of [...bells, ...emails]) {
      told.add(_id);
    }
    return { alertRoles, bells, content: { body, title, ...entity }, emails };
  });
  await Promise.all([
    ...owners.map(({ assignmentField, body, ownerId, title }) =>
      notifyQueryOwner(ctx, ownerId, { body, title, ...entity }, assignmentField)
    ),
    ...heads
      .filter(({ bells, emails }) => bells.length + emails.length > 0)
      .map(({ alertRoles, bells, content, emails }) =>
        publishWorkflowNotification(ctx, {
          bellTargets: { kind: "exactStaff", staffIds: bells.map(({ _id }) => _id) },
          content,
          emailRecipientPurpose:
            emails.length > 0
              ? { kind: "roles", roles: expandNotificationEmailRoles(alertRoles) }
              : undefined,
          emailTargets:
            emails.length > 0
              ? { kind: "staff", staffIds: emails.map(({ _id }) => _id) }
              : { kind: "none" },
        })
      ),
  ]);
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
  const title = "Travel dates or destination changed";
  const notTold = (staffId: string | undefined) => !alreadyTold.includes(staffId);
  if (job?.operationsOwnerId) {
    await notifyStaffInApp(ctx, access, [job.operationsOwnerId].filter(notTold), {
      body: `${query.queryCode}, the query of ${job.jobCode}, ${change}`,
      entityId: job._id,
      entityType: "jobCard",
      title,
    });
    return;
  }
  const heads = (await ctx.db.query("staffUsers").collect()).filter(
    (member) => member.active && member.roles.includes("Operations Head")
  );
  await notifyStaffInApp(ctx, access, heads.map(({ _id }) => _id).filter(notTold), {
    body: `${query.queryCode} ${change}`,
    entityId: query._id,
    entityType: "query",
    title,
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
  queryId: Id<"queries">,
  tripChange: string
) {
  const entity = { entityId: queryId, entityType: "query" as const };
  const roles = OPS_START_ROLES.filter(
    (role) => role !== "Head of Ticketing" || query.ticketingScope !== "Not required"
  );
  await Promise.all([
    publishWorkflowNotification(ctx, {
      bellTargets: { kind: "roles", roles: [...roles] },
      content: {
        body: `${query.queryCode} was confirmed by Sales. Accounts will open a Job Card; contracting, operations, and ticketing can begin traveller master, tickets, passport, visa, and tour manager work.${tripChange}`,
        title: "Order confirmed — prepare operations",
        ...entity,
      },
      emailTargets: { kind: "roles", roles: [...roles] },
    }),
    notifyQueryOwner(ctx, query.contractingOwnerId, {
      body: `${query.queryCode} was confirmed. Prepare revised costing if needed and coordinate operations once the Job Card opens.${tripChange}`,
      title: "Order confirmed on your query",
      ...entity,
    }),
    notifyQueryOwner(
      ctx,
      query.ticketingScope === "Not required" ? undefined : query.ticketingOwnerId,
      {
        body: `${query.queryCode} was confirmed. Prepare ticketing once the Job Card opens.${tripChange}`,
        title: "Order confirmed on your query",
        ...entity,
      }
    ),
  ]);
}

export async function notifyJobCardCreators(
  ctx: NotificationCtx,
  query: { queryCode: string },
  queryId: Id<"queries">,
  tripChange: string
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
          body: `${query.queryCode} is confirmed. Create the Job Card in Accounts.${tripChange}`,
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
