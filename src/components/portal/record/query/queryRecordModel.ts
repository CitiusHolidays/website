import type { api } from "@convex/_generated/api";
import { formatMoney } from "@convex/lib/money";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/formatDate";
import { assignTeamsForm } from "@/lib/portal/assignTeamsForm";
import { PORTAL_PERMISSIONS as P, QUERY_SOURCES, TRAVEL_TYPES } from "@/lib/portal/constants";
import { buildContractingSurfaceStatusAction } from "@/lib/portal/contractingQueryActions";
import { createFocusedEditModalForm } from "@/lib/portal/modalLifecycle";
import {
  assignQueryTeamsButtonLabel,
  canShowAssignQueryTeamsButton,
  getQueryTypeOptions,
} from "@/lib/portal/permissions";
import type { PortalDialogId } from "@/lib/portal/portalDialogs";
import { canDeleteQuery } from "@/lib/portal/queryDeletionAccess";
import { getQueryPrimaryActionKind } from "@/lib/portal/queryListPresentation";
import { buildQueryStatusAction } from "@/lib/portal/queryStatusAction";
import { closeRecordLink } from "@/lib/portal/recordLink";
import type { RecordAction, RecordChip } from "../RecordDocument";
import type { RecordFact, RecordFieldSpec } from "../RecordSection";
import type { RecordValues } from "../recordSave";
import type { RecordWorkspace } from "../recordTypes";
import { listedQueries } from "./listedQuery";

export type QueryDetail = NonNullable<(typeof api.crm.queries.getDetail)["_returnType"]>;

const MAX_NOTES_WORDS = 30;
const YES_NO = ["No", "Yes"];
const READ_PERMISSIONS = [P.VIEW_QUERIES, P.VIEW_CONTRACTING, P.VIEW_JOB_CARDS];

/** The permissions `queries.getDetail` accepts, checked first so a closed read shows as a message. */
export function canReadQueryRecord(workspace: Pick<RecordWorkspace, "canFetch" | "has">) {
  return Boolean(workspace.canFetch) && READ_PERMISSIONS.some(workspace.has);
}

/** Loaded ids in the order the current page lists them. */
export function queryListOrder(workspace: RecordWorkspace): readonly string[] {
  const rows: readonly { id: string }[] = workspace.boardRows ?? listedQueries(workspace) ?? [];
  return rows.map((row) => row.id);
}

/** The query as its edit form would hold it. */
export function queryFormValues(query: QueryDetail): RecordValues {
  const form = Object.entries(createFocusedEditModalForm("query", query) ?? {});
  return Object.fromEntries(form.map(([name, value]) => [name, String(value ?? "")]));
}

function travelWindow(query: QueryDetail) {
  if (!query.travelStartDate) {
    return "";
  }
  const start = formatDisplayDate(query.travelStartDate);
  return query.travelEndDate ? `${start} – ${formatDisplayDate(query.travelEndDate)}` : start;
}

export function queryChips(query: QueryDetail): RecordChip[] {
  const chips = [
    { id: "destination", label: query.destination },
    { id: "travel", label: travelWindow(query) },
    { id: "pax", label: `${query.paxCount} pax` },
    { id: "type", label: query.queryType },
  ];
  return chips.filter((chip) => chip.label);
}

const DATE_FIELDS: RecordFieldSpec[] = [
  { label: "Travel Date From", name: "travelStartDate", type: "date" },
  { label: "Travel Date To", name: "travelEndDate", type: "date" },
];
const DESTINATION_FIELD: RecordFieldSpec = { label: "Destination", name: "destination" };

export function tripFields(access: RecordWorkspace["access"]): RecordFieldSpec[] {
  return [
    DESTINATION_FIELD,
    { label: "No. of Pax", name: "paxCount", required: true, type: "number" },
    ...DATE_FIELDS,
    {
      label: "Query Type",
      name: "queryType",
      options: getQueryTypeOptions(access),
      type: "select",
    },
    { label: "Travel Type", name: "travelType", options: TRAVEL_TYPES, type: "select" },
    { label: "Travel in Series", name: "travelInBatches", options: YES_NO, type: "select" },
    {
      label: "Series Details",
      name: "batchingNotes",
      type: "textarea",
      when: (draft) => draft.travelInBatches === "Yes",
    },
    { label: "Notes", maxWords: MAX_NOTES_WORDS, name: "notes", type: "textarea" },
  ];
}

export const CLIENT_FIELDS: RecordFieldSpec[] = [
  { label: "Client / Company", name: "clientName", required: true },
  { label: "Contact Person", name: "contactPerson" },
  { label: "Mobile", name: "contactMobile" },
  { label: "Source", name: "source", options: QUERY_SOURCES, type: "select" },
];

export const COMMERCIAL_FIELDS: RecordFieldSpec[] = [
  { label: "Budget per Person (INR, pre-tax)", name: "budgetAmount", type: "number" },
];

export function tripFacts(query: QueryDetail): RecordFact[] {
  const series = query.batchingNotes.trim();
  return [
    { id: "destination", label: "Destination", value: query.destination },
    { id: "pax", label: "Travellers", value: `${query.paxCount} pax` },
    { id: "dates", label: "Travel dates", value: travelWindow(query) },
    { id: "type", label: "Travel type", value: query.travelType },
    ...(query.travelInBatches
      ? [
          {
            id: "series",
            label: "Travel in Series",
            value: series ? `Yes · ${series}` : "Yes",
            wide: true,
          },
        ]
      : []),
    { id: "notes", label: "Notes", value: query.notes.trim(), wide: true },
  ];
}

export function clientFacts(query: QueryDetail): RecordFact[] {
  return [
    { id: "client", label: "Client / Company", value: query.clientName },
    { id: "contact", label: "Contact Person", value: query.contactPerson },
    { id: "mobile", label: "Mobile", value: query.contactMobile },
    { id: "source", label: "Source", value: query.source },
  ];
}

export function teamFacts(query: QueryDetail): RecordFact[] {
  const ticketingNeeded = query.ticketingScope !== "Not required";
  return [
    { id: "sales", label: "Sales Rep", value: query.salesOwnerName },
    { id: "contracting", label: "Contracting SPOC", value: query.contractingOwnerName },
    { id: "scope", label: "Ticketing Scope", value: query.ticketingScope },
    {
      id: "ticketing",
      label: "Ticketing SPOC",
      value: query.ticketingOwnerName || (ticketingNeeded ? "" : "Not required"),
    },
  ];
}

export function commercialFacts(query: QueryDetail): RecordFact[] {
  const { proposalPreview: proposal } = query;
  const confirmed = query.salesStatus === "Order Confirmed";
  return [
    {
      id: "budget",
      label: "Budget per Person",
      value: query.budgetAmount ? formatMoney(query.budgetAmount) : "",
    },
    ...(proposal
      ? [{ id: "cost", label: "Proposal cost per pax", value: formatMoney(proposal.costPrice) }]
      : []),
    ...(confirmed && query.approxMargin !== null
      ? [{ id: "margin", label: "Approx. margin", value: formatMoney(query.approxMargin) }]
      : []),
    ...(query.leadStage === "Lost"
      ? [{ id: "lost", label: "Lost reason", value: query.lostReason, wide: true }]
      : []),
  ];
}

/** The dated steps the record itself holds, newest first. */
export function queryEvents(query: QueryDetail) {
  return [
    { at: query.updatedAt, label: "Last edited" },
    { at: query.confirmedAt, label: "Order confirmed" },
    { at: query.submittedToContractingAt, label: "Submitted to Contracting" },
    { at: query.createdAt, label: "Query created" },
  ].flatMap(({ at, label }) => (at ? [{ at: formatDisplayDateTime(at), label }] : []));
}

export interface QueryMissingFact {
  actionLabel: string;
  /** Absent when the fact is set through the assignment form. */
  fields?: RecordFieldSpec[];
  message: string;
}

/** The first missing fact this person can supply, in the order the list warns about them. */
export function queryMissingFact(
  query: QueryDetail,
  { canAssign, canManage }: { canAssign: boolean; canManage: boolean }
): QueryMissingFact | null {
  if (query.leadStage === "Lost") {
    return null;
  }
  if (canAssign && query.submittedToContractingAt) {
    if (!query.contractingOwnerId) {
      return { actionLabel: "Assign", message: "No Contracting SPOC is assigned yet." };
    }
    if (!query.ticketingScope) {
      return { actionLabel: "Set scope", message: "The Ticketing Scope is not set." };
    }
    if (query.ticketingScope !== "Not required" && !query.ticketingOwnerId) {
      return { actionLabel: "Assign", message: "No Ticketing SPOC is assigned yet." };
    }
  }
  if (!canManage) {
    return null;
  }
  if (!query.destination.trim()) {
    return {
      actionLabel: "Add destination",
      fields: [DESTINATION_FIELD],
      message: "The destination is not set.",
    };
  }
  if (!query.travelStartDate) {
    return {
      actionLabel: "Add dates",
      fields: DATE_FIELDS,
      message: "The travel dates are not set.",
    };
  }
  return null;
}

type FormOpener = {
  initial: Parameters<RecordWorkspace["openModal"]>[1];
  modal: PortalDialogId;
} | null;

/** The query's existing commands and forms. The list row offers the same ones, by the same rules. */
export function queryActions(query: QueryDetail, workspace: RecordWorkspace) {
  const { access, deleteItem, has, openModal, removeQuery, submitToContracting } = workspace;
  const queryId = String(query.id);
  const canManage = has(P.MANAGE_QUERIES);
  const canAssign = canShowAssignQueryTeamsButton(access, query);
  const primaryKind = getQueryPrimaryActionKind({
    canAssignTeams: canAssign,
    canManageQueries: canManage,
    contractingStatus: query.contractingStatus,
    salesStatus: query.salesStatus,
    submittedToContractingAt: query.submittedToContractingAt,
  });
  const opens = (id: string, label: string, target: FormOpener): RecordAction | null =>
    target ? { id, label, onSelect: () => openModal(target.modal, target.initial) } : null;

  const sales = canManage ? buildQueryStatusAction(query, has) : null;
  const contracting = buildContractingSurfaceStatusAction(query, has);
  const assign = canAssign
    ? opens("assign", assignQueryTeamsButtonLabel(access), {
        initial: assignTeamsForm(query),
        modal: "assignQueryTeams",
      })
    : null;
  const decision = sales ? opens("decision", sales.label, sales) : null;
  const status = contracting
    ? opens("status", canManage ? "Contracting status" : contracting.label, contracting)
    : null;
  const submit: RecordAction = {
    id: "submit",
    label: "Submit to Contracting",
    onSelect: () => submitToContracting({ queryId }),
    pendingLabel: "Submitting…",
  };
  const editable = [
    opens("edit", "Edit query", {
      initial: { entityId: queryId, focusedDetailType: "query" },
      modal: "query",
    }),
    opens("itinerary", "Reference Itinerary", {
      initial: { queryCode: query.queryCode, queryId },
      modal: "queryAttachments",
    }),
  ];
  const files = opens("files", "Files", {
    initial: { entityId: queryId, entryPoint: "query" },
    modal: "commercialFiles",
  });
  const remove: RecordAction = {
    danger: true,
    id: "delete",
    label: "Delete query",
    onSelect: () =>
      deleteItem(
        query.queryCode,
        async (args: { queryId: string }) => {
          const result = await removeQuery(args);
          closeRecordLink();
          return result;
        },
        { queryId }
      ),
  };

  const main =
    { assign, status: decision, submit }[primaryKind ?? "assign"] ?? (canManage ? null : status);
  const rest = [
    ...(canManage ? editable : []),
    files,
    assign,
    decision,
    status,
    canManage && canDeleteQuery(access) ? remove : null,
  ];
  return {
    assign,
    canManage,
    files,
    main,
    menu: rest.filter((action) => action !== null).filter((action) => action.id !== main?.id),
  };
}
