import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { toNumber } from "@/lib/portal/formUtils";
import { allTogether, changedFields } from "@/lib/portal/recordChanges";
import { propertiesWhen } from "@/lib/runtimeValues";
import {
  NOTHING_CHANGED,
  saveChanges,
  sendSeen,
  uploadToSaved,
  withoutBlankChoices,
} from "./saveChanges";
import { normalizedTicketingScope } from "./shared";

const TRAVEL_DATES = allTogether("travelStartDate", "travelEndDate");
const QUERY_TOGETHER = {
  ...TRAVEL_DATES,
  ...allTogether("batchingNotes", "travelInBatches"),
  ...allTogether("salesOwnerName", "salesOwnerStaffId"),
};
const QUERY_CHOICES = ["queryType", "source", "travelType"];
/** The server puts the first Query's client on a Proposal unless the form names one. */
const PROPOSAL_TOGETHER = { queryIds: ["clientName"] };

/** An amount, or null while its field is blank: a typed 0 is a price, a blank one is not. */
const amountOrBlank = (value) => (String(value ?? "").trim() ? toNumber(value, 0) : null);

function blankAsZero(values, fields) {
  const amounts = new Set(fields);
  return Object.fromEntries(
    Object.entries(values).map(([field, value]) => [
      field,
      value === null && amounts.has(field) ? 0 : value,
    ])
  );
}

/**
 * The server accepts only an active Sales Rep. A saved Query can belong to someone who has left or
 * holds another role, so its person is sent only when changed: left out, the server keeps them.
 */
function changedSalesOwner(form) {
  const kept =
    form.entityId && !form.salesOwnerStaffId && form.salesOwnerName === form._savedSalesOwnerName;
  return kept
    ? {}
    : {
        salesOwnerName: form.salesOwnerName,
        salesOwnerStaffId: form.salesOwnerStaffId || undefined,
      };
}

const isInBatches = (form) => form.travelInBatches === "Yes" || form.travelInBatches === true;

const queryValues = (form) => ({
  batchingNotes: isInBatches(form) ? form.batchingNotes : "",
  budgetAmount: toNumber(form.budgetAmount, 0),
  clientName: form.clientName,
  contactMobile: form.contactMobile,
  contactPerson: form.contactPerson,
  destination: form.destination,
  notes: form.notes,
  paxCount: toNumber(form.paxCount, 1),
  queryType: form.queryType,
  ...changedSalesOwner(form),
  source: form.source,
  travelEndDate: form.travelEndDate,
  travelInBatches: isInBatches(form),
  travelStartDate: form.travelStartDate,
  travelType: form.travelType,
});

const jobCardValues = (form) => ({
  clientName: form.clientName,
  confirmedPax: toNumber(form.confirmedPax, 1),
  destination: form.destination,
  roomCount: toNumber(form.roomCount, 0),
  travelEndDate: form.travelEndDate,
  travelStartDate: form.travelStartDate,
});

const PROPOSAL_AMOUNTS = ["airfarePerPax", "landCostPerPax", "sellingPrice", "visaCostPerPax"];

function linkedQueryIds({ queryId, queryIds }) {
  if (Array.isArray(queryIds) && queryIds.length > 0) {
    return queryIds;
  }
  return queryId ? [queryId] : [];
}

const proposalValues = (form) => ({
  airfarePerPax: amountOrBlank(form.airfarePerPax),
  clientName: form.clientName,
  itinerarySummary: form.itinerarySummary,
  landCostPerPax: amountOrBlank(form.landCostPerPax),
  queryIds: linkedQueryIds(form),
  sellingPrice: amountOrBlank(form.sellingPrice),
  taxRate: form.taxRate === "" ? null : toNumber(form.taxRate, 0),
  visaCostPerPax: amountOrBlank(form.visaCostPerPax),
});

const CONTRACTING_COSTS = ["contractingAirlinesCost", "contractingLandCost", "contractingVisaCost"];

const contractingValues = (form) => ({
  contractingAirlinesCost: amountOrBlank(form.contractingAirlinesCost),
  contractingLandCost: amountOrBlank(form.contractingLandCost),
  contractingStatus: form.contractingStatus,
  contractingVisaCost: amountOrBlank(form.contractingVisaCost),
});

const teamValues = (form) => ({
  contractingStaffId: String(form.staffId ?? "").trim(),
  ticketingScope: normalizedTicketingScope(form.ticketingScope) ?? "",
  ticketingStaffId: String(form.ticketingStaffId ?? "").trim(),
});

/** The trip as this decision settles it. Other decisions leave the trip alone. */
function decisionTripValues(form, decision) {
  if (!["Date/Destination Change Required", "Order Confirmed"].includes(decision)) {
    return {};
  }
  const trip = {
    destination: form.destination,
    travelEndDate: form.travelEndDate,
    travelStartDate: form.travelStartDate,
  };
  return decision === "Order Confirmed"
    ? { ...trip, confirmedPax: toNumber(form.confirmedPax, 1) }
    : trip;
}

/**
 * A decision is made on the status and the trip on screen, so all of it is checked. Only what the
 * person changed of the trip is sent.
 */
function decisionTrip(form, decision) {
  const current = decisionTripValues(form, decision);
  if (!form._opened) {
    return { fields: current, opened: current, seen: {} };
  }
  const opened = {
    ...decisionTripValues({ ...form, ...form._opened }, decision),
    salesStatus: form.salesStatus,
    ...form._saved,
  };
  const change = changedFields({ current, opened, together: TRAVEL_DATES });
  const checked = Object.entries(opened).filter(
    ([field, value]) => value !== undefined && (field === "salesStatus" || field in current)
  );
  return { fields: change?.fields ?? {}, opened, seen: { seen: Object.fromEntries(checked) } };
}

/**
 * Gives a Query or a Job Card one owner. The form shows nobody at first, so `_owners` holds whom each
 * record had when it opened. After a refusal the form has read who it is now.
 */
async function assignOwner(form, { id, recordId, send, staffId }) {
  const known = form._saved?.staffId ?? form._owners?.[recordId];
  await sendSeen(
    form,
    // Whoever this person chose stays chosen, also when the record had them already at first.
    { current: { staffId }, opened: {} },
    async () =>
      await send({
        [id]: recordId,
        staffId,
        ...propertiesWhen(known !== undefined, () => ({ seen: { staffId: known } })),
      })
  );
}

export function createCommercialModalCommands(deps) {
  const assignJobCardOwner = (send) => async (form) =>
    await assignOwner(form, {
      id: "jobCardId",
      recordId: form.jobCardId,
      send,
      staffId: form.staffId,
    });
  return {
    addJobCardCollaborator: async (form) =>
      await deps.addJobCardCollaborator({
        jobCardId: form.jobCardId || form.entityId,
        staffId: form.staffId,
      }),
    addProposalCollaborator: async (form) =>
      await deps.addProposalCollaborator({
        proposalId: form.proposalId || form.entityId,
        staffId: form.staffId,
      }),
    assignContracting: async (form) =>
      await assignOwner(form, {
        id: "queryId",
        recordId: form.queryId,
        send: deps.assignContracting,
        staffId: form.staffId,
      }),
    assignContractingOwner: assignJobCardOwner(deps.assignContractingOwner),
    assignJobCardCreator: async (form) =>
      await deps.assignJobCardCreator({ queryId: form.queryId, staffId: form.staffId }),
    assignOperationsOwner: assignJobCardOwner(deps.assignOperationsOwner),
    assignQueryTeams: async (form) => {
      const written = await saveChanges(form, {
        choices: ["contractingStaffId", "ticketingScope", "ticketingStaffId"],
        send: (values) => deps.assignQueryTeams({ queryId: form.queryId, ...values }),
        toValues: teamValues,
      });
      return written ? undefined : NOTHING_CHANGED;
    },
    assignQueryTicketing: async (form) =>
      await assignOwner(form, {
        id: "queryId",
        recordId: form.queryId,
        send: deps.assignQueryTicketing,
        staffId: form.ticketingStaffId || form.staffId,
      }),
    assignTicketingOwner: assignJobCardOwner(deps.assignTicketingOwner),
    jobCard: async (form) => {
      if (!form.entityId) {
        await deps.createJobCard({
          ...jobCardValues(form),
          proposalId: form.proposalId || undefined,
          queryId: form.queryId,
        });
        return;
      }
      const written = await saveChanges(form, {
        send: (values) => deps.updateJobCard({ jobCardId: form.entityId, ...values }),
        together: TRAVEL_DATES,
        toValues: jobCardValues,
      });
      return written ? undefined : NOTHING_CHANGED;
    },
    proposal: async (form) => {
      if (!form.entityId) {
        const { taxRate, ...values } = blankAsZero(proposalValues(form), PROPOSAL_AMOUNTS);
        await deps.createProposal(taxRate === null ? values : { ...values, taxRate });
        return;
      }
      const written = await saveChanges(form, {
        send: (values) =>
          deps.updateProposal({
            proposalId: form.entityId,
            ...blankAsZero(values, PROPOSAL_AMOUNTS),
          }),
        together: PROPOSAL_TOGETHER,
        toValues: proposalValues,
      });
      return written ? undefined : NOTHING_CHANGED;
    },
    query: async (form) => {
      let queryId = form.entityId;
      let written = true;
      if (queryId) {
        written = await saveChanges(form, {
          choices: QUERY_CHOICES,
          filledByServer: ["salesOwnerName"],
          // `queryValues` leaves out a Sales Rep nobody changed.
          openedValues: { salesOwnerName: form._savedSalesOwnerName ?? "" },
          send: (values) => deps.updateQuery({ queryId: form.entityId, ...values }),
          together: QUERY_TOGETHER,
          toValues: queryValues,
          unchecked: ["salesOwnerStaffId"],
        });
      } else {
        const created = await deps.createQuery({
          ...withoutBlankChoices(queryValues(form), QUERY_CHOICES),
          contractingStaffId: form.staffId || undefined,
          ticketingScope: normalizedTicketingScope(form.ticketingScope),
        });
        queryId = created.id;
      }
      // The drawer saves the same Query without choosing files.
      const files = deps.pendingQueryFiles ?? [];
      if (files.length > 0) {
        await uploadToSaved({
          form,
          id: queryId,
          noun: "query",
          // The form of a saved Query names its SPOC instead of offering the choice.
          shown: form.entityId
            ? {}
            : {
                _contractingOwnerName:
                  deps.team?.find((member) => member.id === form.staffId)?.name ?? "",
              },
          upload: () =>
            deps.uploadQueryFiles({
              attachQueryFile: deps.attachQueryFile,
              files,
              generateUploadUrl: deps.generateQueryUploadUrl,
              queryId,
            }),
        });
      }
      return written || files.length > 0 || form._created ? undefined : NOTHING_CHANGED;
    },
    queryStatus: async (form) => {
      if (!deps.has(P.MANAGE_CONTRACTING)) {
        return NOTHING_CHANGED;
      }
      const written = await saveChanges(form, {
        send: (values) =>
          deps.updateContractingProgress({
            queryId: form.queryId,
            ...blankAsZero(values, CONTRACTING_COSTS),
          }),
        toValues: contractingValues,
      });
      return written ? undefined : NOTHING_CHANGED;
    },
    removeJobCardCollaborator: async (form) =>
      await deps.removeJobCardCollaborator({
        jobCardId: form.jobCardId || form.entityId,
        staffId: form.staffId,
      }),
    removeProposalCollaborator: async (form) =>
      await deps.removeProposalCollaborator({
        proposalId: form.proposalId || form.entityId,
        staffId: form.staffId,
      }),
    salesDecision: async (form) => {
      const decision = form.salesDecision || form.salesStatus || "Proposal in discussion";
      const payload = {
        lostReason: decision === "Order Lost" ? form.lostReason : undefined,
        lostReasonOther: decision === "Order Lost" ? form.lostReasonOther : undefined,
        queryId: form.queryId,
        salesStatus: decision,
      };
      if (decision === "Order Confirmed") {
        payload.proposalId = form.proposalId;
        payload.proposalRevision = Number(form.proposalRevision);
      }
      const queryRow = deps.queries.find((query) => query.id === form.queryId);
      const confirmed =
        decision === "Order Confirmed" ||
        queryRow?.salesStatus === "Order Confirmed" ||
        queryRow?.contractingStatus === "Order Confirmed";
      if (confirmed && form.approxMargin !== "") {
        payload.approxMargin = toNumber(form.approxMargin, 0);
      }
      const { fields, opened, seen } = decisionTrip(form, decision);
      await sendSeen(form, { current: decisionTripValues(form, decision), opened }, () =>
        deps.applySalesDecision({ ...payload, ...fields, ...seen })
      );
    },
  };
}
