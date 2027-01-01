import { ConvexError } from "convex/values";
import { propertiesWhen, type RuntimeObject } from "../lib/runtimeValues";
import { resolveContractingPipelineColumn } from "./contractingPipelinePolicy";
import { queryRequiresTicketingWork } from "./jobCardNotifications";
import type {
  ContractingProgress,
  ContractingStatus,
  LeadStage,
  LeadStageStorage,
  LostReason,
  QueryStatusArgs,
  SalesDecision,
  SalesStatus,
} from "./queryValidators";
import { resolveSalesPipelineStage } from "./salesPipelinePolicy";

interface PipelineStatusFields {
  contractingStatus?: ContractingStatus;
  leadStage?: LeadStageStorage;
  salesStatus?: SalesStatus;
}

type QueryStatusPatch = RuntimeObject & PipelineStatusFields;

/**
 * When a write moves a Query to another board column, the time it entered that column. A write that
 * leaves the column unchanged returns no stamp for that board, so re-submitting never resets it.
 */
export function stageChangeStamps(
  current: PipelineStatusFields,
  changes: PipelineStatusFields,
  now: number
) {
  const next = { ...current, ...changes };
  return {
    ...propertiesWhen(
      resolveContractingPipelineColumn(current) !== resolveContractingPipelineColumn(next),
      () => ({ contractingStageChangedAt: now })
    ),
    ...propertiesWhen(
      resolveSalesPipelineStage(current) !== resolveSalesPipelineStage(next),
      () => ({
        salesStageChangedAt: now,
      })
    ),
  };
}

export interface SalesDecisionCommand {
  approxMargin?: number;
  commandId?: string;
  confirmedPax?: number;
  destination?: string;
  lostReason?: LostReason;
  lostReasonOther?: string;
  proposalId?: string;
  proposalRevision?: number;
  queryId: string;
  salesStatus: SalesDecision;
  travelEndDate?: string;
  travelStartDate?: string;
}

export interface ContractingProgressCommand {
  contractingAirlinesCost?: number;
  contractingLandCost?: number;
  /** Left out, the status stays as it is. */
  contractingStatus?: ContractingProgress;
  contractingVisaCost?: number;
  queryId: string;
}

const SALES_DECISION_FIELDS = [
  "approxMargin",
  "commandId",
  "confirmedPax",
  "destination",
  "lostReason",
  "lostReasonOther",
  "proposalId",
  "proposalRevision",
  "queryId",
  "salesStatus",
  "travelEndDate",
  "travelStartDate",
] as const satisfies readonly (keyof SalesDecisionCommand)[];
const SALES_DECISION_FIELD_SET = new Set<string>(SALES_DECISION_FIELDS);

function supplied(args: SalesDecisionCommand, field: keyof SalesDecisionCommand) {
  return field in args && args[field] !== undefined;
}

function assertLostDecisionFields(args: SalesDecisionCommand) {
  if (!args.lostReason) {
    throw new ConvexError("Select a lost reason.");
  }
  if (args.lostReason === "Other" && !args.lostReasonOther?.trim()) {
    throw new ConvexError("Enter the other lost reason.");
  }
}

function assertConfirmedDecisionFields(args: SalesDecisionCommand) {
  if (!args.commandId?.trim()) {
    throw new ConvexError("Command ID is required to confirm an order");
  }
  if (!args.proposalId?.trim()) {
    throw new ConvexError(
      "Choose the Proposal the client accepted, then confirm the order. Only the newest version sent to Sales can be chosen, and its price is used."
    );
  }
  if (!(Number.isSafeInteger(args.proposalRevision) && Number(args.proposalRevision) > 0)) {
    throw new ConvexError(
      "Choose the Proposal the client accepted, then confirm the order. Only the newest version sent to Sales can be chosen, and its price is used."
    );
  }
}

export function assertSalesDecisionFieldsAllowed(args: SalesDecisionCommand) {
  for (const field of Object.keys(args)) {
    if (!SALES_DECISION_FIELD_SET.has(field)) {
      throw new ConvexError(`Sales Decision does not accept ${field}.`);
    }
  }
  const decisionFields = {
    "Date/Destination Change Required": new Set([
      "destination",
      "travelEndDate",
      "travelStartDate",
    ]),
    "Order Confirmed": new Set([
      "approxMargin",
      "commandId",
      "confirmedPax",
      "destination",
      "proposalId",
      "proposalRevision",
      "travelEndDate",
      "travelStartDate",
    ]),
    "Order Lost": new Set(["lostReason", "lostReasonOther"]),
    "Proposal in discussion": new Set(),
  } satisfies Record<SalesDecision, Set<string>>;
  const always = new Set(["queryId", "salesStatus"]);
  for (const field of SALES_DECISION_FIELDS) {
    if (
      always.has(field) ||
      decisionFields[args.salesStatus].has(field) ||
      !supplied(args, field)
    ) {
      continue;
    }
    throw new ConvexError(`${args.salesStatus} does not accept ${field}.`);
  }
  if (args.salesStatus === "Order Lost") {
    assertLostDecisionFields(args);
  }
  if (args.salesStatus === "Order Confirmed") {
    assertConfirmedDecisionFields(args);
  }
}

export function buildSalesDecisionPatch({
  args,
  now,
}: {
  args: SalesDecisionCommand;
  now: number;
}): QueryStatusPatch {
  assertSalesDecisionFieldsAllowed(args);
  const patch: QueryStatusPatch = { salesStatus: args.salesStatus, updatedAt: now };
  if (args.salesStatus === "Order Confirmed") {
    Object.assign(patch, {
      approxMargin: args.approxMargin === undefined ? undefined : Math.max(args.approxMargin, 0),
      confirmedAt: now,
      contractingStatus: "Order Confirmed",
      leadStage: "Confirmation",
      lostReason: undefined,
      lostReasonOther: undefined,
      reassignToTeams: false,
    });
    if (args.confirmedPax !== undefined) {
      patch.paxCount = Math.max(args.confirmedPax, 1);
    }
  } else if (args.salesStatus === "Order Lost") {
    Object.assign(patch, {
      contractingStatus: "Order Lost",
      leadStage: "Lost",
      lostReason: args.lostReason,
      lostReasonOther: args.lostReasonOther?.trim() || "",
      reassignToTeams: false,
    });
  } else if (args.salesStatus === "Date/Destination Change Required") {
    Object.assign(patch, {
      contractingStatus: "Proposal in progress",
      leadStage: "Negotiation",
      lostReason: undefined,
      lostReasonOther: undefined,
      reassignToTeams: true,
    });
  } else {
    Object.assign(patch, {
      leadStage: "Proposal",
      lostReason: undefined,
      lostReasonOther: undefined,
      reassignToTeams: false,
    });
  }
  if (args.destination !== undefined) {
    patch.destination = args.destination.trim();
  }
  if (args.travelStartDate !== undefined) {
    patch.travelStartDate = args.travelStartDate;
  }
  if (args.travelEndDate !== undefined) {
    patch.travelEndDate = args.travelEndDate;
  }
  return patch;
}

export function buildContractingProgressPatch({
  args,
  now,
}: {
  args: ContractingProgressCommand;
  now: number;
}): QueryStatusPatch {
  const patch: QueryStatusPatch = { updatedAt: now };
  if (args.contractingStatus !== undefined) {
    patch.contractingStatus = args.contractingStatus;
  }
  if (args.contractingLandCost !== undefined) {
    patch.contractingLandCost = Math.max(args.contractingLandCost, 0);
  }
  if (args.contractingAirlinesCost !== undefined) {
    patch.contractingAirlinesCost = Math.max(args.contractingAirlinesCost, 0);
  }
  if (args.contractingVisaCost !== undefined) {
    patch.contractingVisaCost = Math.max(args.contractingVisaCost, 0);
  }
  return patch;
}

function formatRevisionDate(value?: string) {
  if (!value?.trim()) {
    return "Not set";
  }
  const [year, month, day] = value.split("-");
  if (!(year && month && day)) {
    return value;
  }
  return `${day}/${month}/${year}`;
}

function formatRevisionWindow(start?: string, end?: string) {
  const startLabel = formatRevisionDate(start);
  const endLabel = formatRevisionDate(end);
  if (startLabel === "Not set" && endLabel === "Not set") {
    return "Not set";
  }
  if (endLabel === "Not set" || startLabel === endLabel) {
    return startLabel;
  }
  return `${startLabel} – ${endLabel}`;
}

interface TripDetails {
  destination?: string;
  travelEndDate?: string;
  travelStartDate?: string;
}

/** The destination and dates after an edit. A field the edit leaves out stays as it is. */
function tripDetailsAfter(current: TripDetails, edit: TripDetails) {
  return {
    destination: (edit.destination ?? current.destination)?.trim() ?? "",
    travelEndDate: edit.travelEndDate ?? current.travelEndDate ?? "",
    travelStartDate: edit.travelStartDate ?? current.travelStartDate ?? "",
  };
}

export function tripDetailsChange(current: TripDetails, edit: TripDetails) {
  const before = tripDetailsAfter(current, {});
  const after = tripDetailsAfter(current, edit);
  return (
    before.destination !== after.destination ||
    before.travelStartDate !== after.travelStartDate ||
    before.travelEndDate !== after.travelEndDate
  );
}

export function assertRevisionHasActualChange(current: TripDetails, args: QueryStatusArgs) {
  if (args.salesStatus !== "Date/Destination Change Required") {
    return;
  }
  if (!tripDetailsChange(current, args)) {
    throw new ConvexError(
      "Change at least one destination or travel date before submitting revision."
    );
  }
}

export function assertConfirmedQueryIsTerminal(
  current: { contractingStatus: string; salesStatus: string },
  _args: QueryStatusArgs
) {
  const terminalStatus = [current.salesStatus, current.contractingStatus].find((status) =>
    ["Order Confirmed", "Order Lost"].includes(status)
  );
  if (terminalStatus) {
    throw new ConvexError(
      `This Query is already ${terminalStatus}. That is final, so its status cannot be changed any more.`
    );
  }
}

export function buildQueryStatusPatch({
  args,
  now,
}: {
  args: QueryStatusArgs;
  now: number;
}): QueryStatusPatch {
  if (args.salesStatus && !args.contractingStatus && !args.leadStage) {
    // SAFETY: the branch requires only salesStatus and excludes every conflicting command field.
    return buildSalesDecisionPatch({ args: args as SalesDecisionCommand, now });
  }
  if (args.contractingStatus && !args.salesStatus && !args.leadStage) {
    if (["Order Confirmed", "Order Lost"].includes(args.contractingStatus)) {
      throw new ConvexError("Only Sales can confirm or lose an order, with Sales Decision.");
    }
    // SAFETY: the branch requires only contractingStatus and excludes every conflicting command field.
    return buildContractingProgressPatch({ args: args as ContractingProgressCommand, now });
  }
  throw new ConvexError(
    "Use one Sales Decision or one Contracting Progress command; mixed status updates are rejected."
  );
}

interface CurrentQueryStatus {
  contractingOwnerId?: string;
  contractingStatus: ContractingStatus;
  destination?: string;
  leadStage?: LeadStage | "Closed";
  queryCode: string;
  salesStatus: SalesStatus;
  ticketingOwnerId?: string;
  ticketingScope?: string;
  travelEndDate?: string;
  travelStartDate?: string;
}

interface PlannedRoleNotification {
  body: string;
  /** Whose email alerts it follows, when not those of `roles`. Empty for a bell only. */
  emailRoles?: string[];
  roles: string[];
  title: string;
}

interface PlannedOwnerNotification {
  assignmentField?: "contractingOwnerId" | "ticketingOwnerId";
  body: string;
  ownerId: string;
  title: string;
}

export const SCOPE_NOT_SET = "Ticketing Scope is not set.";

/** What an edit changes of the destination and dates, old and new, for a notice. */
export function describeTripDetailsChange(current: TripDetails, edit: TripDetails) {
  const before = tripDetailsAfter(current, {});
  const next = tripDetailsAfter(current, edit);
  const oldDates = formatRevisionWindow(before.travelStartDate, before.travelEndDate);
  const newDates = formatRevisionWindow(next.travelStartDate, next.travelEndDate);
  const hasOtherDates =
    before.travelStartDate !== next.travelStartDate || before.travelEndDate !== next.travelEndDate;
  // A trip of one day reads the same with and without its last day.
  const dates = oldDates === newDates ? newDates : `${oldDates} → ${newDates}`;
  return [
    before.destination !== next.destination &&
      `Destination: ${before.destination || "Not set"} → ${next.destination || "Not set"}.`,
    hasOtherDates && `Travel dates: ${dates}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function buildRevisionNotificationBody(current: CurrentQueryStatus, args: QueryStatusArgs) {
  return `${current.queryCode} needs a revised proposal. ${describeTripDetailsChange(current, args)}`.trim();
}

export function buildQueryStatusNotificationPlan({
  current,
  args,
  isNewlyConfirmed,
}: {
  current: CurrentQueryStatus;
  args: QueryStatusArgs;
  wasConfirmed: boolean;
  isNewlyConfirmed: boolean;
}) {
  const roleNotifications: PlannedRoleNotification[] = [];
  const ownerNotifications: PlannedOwnerNotification[] = [];
  const addOwnerNotification = (
    ownerId: string | undefined,
    notification: Omit<PlannedOwnerNotification, "ownerId">
  ) => {
    if (!ownerId || ownerNotifications.some((entry) => entry.ownerId === ownerId)) {
      return;
    }
    ownerNotifications.push({ ownerId, ...notification });
  };

  if (args.salesStatus === "Date/Destination Change Required") {
    const revisionBody = buildRevisionNotificationBody(current, args);
    addOwnerNotification(current.contractingOwnerId, {
      assignmentField: "contractingOwnerId",
      body: revisionBody,
      title: "Revise proposal",
    });
    if (queryRequiresTicketingWork(current)) {
      addOwnerNotification(current.ticketingOwnerId, {
        assignmentField: "ticketingOwnerId",
        body: revisionBody,
        title: "Revise proposal costing",
      });
      roleNotifications.push({
        body: revisionBody,
        roles: ["Head of Ticketing"],
        title: "Sales revision — ticketing oversight",
      });
    } else if (!current.ticketingScope?.trim()) {
      roleNotifications.push({
        body: `${revisionBody} ${SCOPE_NOT_SET}`,
        emailRoles: [],
        roles: ["Head of Ticketing"],
        title: "Sales revision — ticketing oversight",
      });
    }
    roleNotifications.push(
      {
        body: revisionBody,
        roles: ["Contracting Head"],
        title: "Sales revision — contracting oversight",
      },
      {
        body: revisionBody,
        roles: ["Operations Head"],
        title: "Sales revision — operations oversight",
      }
    );
  }

  if (args.salesStatus === "Order Lost") {
    roleNotifications.push({
      body: `${current.queryCode} was marked lost by Sales.`,
      roles: ["Contracting Head"],
      title: "Order lost",
    });
    addOwnerNotification(current.contractingOwnerId, {
      body: `${current.queryCode} was marked lost by Sales.`,
      title: "Order lost on your query",
    });
    addOwnerNotification(
      queryRequiresTicketingWork(current) ? current.ticketingOwnerId : undefined,
      {
        body: `${current.queryCode} was marked lost by Sales.`,
        title: "Order lost on your query",
      }
    );
  }

  if (isNewlyConfirmed) {
    roleNotifications.push({
      body: `${current.queryCode} has been confirmed by Sales.`,
      roles: ["Finance"],
      title: "Order confirmed",
    });
  }

  return {
    notifyJobCardCreators: isNewlyConfirmed,
    notifyOrderConfirmedWorkflow: isNewlyConfirmed,
    ownerNotifications,
    roleNotifications,
  };
}
