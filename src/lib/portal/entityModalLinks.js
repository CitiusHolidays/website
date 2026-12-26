"use client";

import { flightStops } from "@/lib/portal/bookingFlights";
import { INITIAL_FORM } from "@/lib/portal/workspaceContract";

function jobCardSelectOptions(jobCards, { required = false, allowUnassigned = false } = {}) {
  const options = jobCards.map((job) => ({
    label: `${job.jobCode} - ${job.clientName}`,
    value: job.id,
  }));
  if (allowUnassigned) {
    return [{ label: "Unassigned", value: "" }, ...options];
  }
  if (required) {
    return [{ label: "Select job card…", value: "" }, ...options];
  }
  return options;
}

/**
 * The record a form is already linked to can sit outside the loaded list. `saved` then names it by
 * what its own row carries, so the field reads as that record and not as an unknown one.
 */
function withSavedLink(options, saved, value) {
  if (
    !(value && saved?.label) ||
    value !== saved.id ||
    options.some((option) => option.value === value)
  ) {
    return options;
  }
  return [...options, { disabled: true, label: saved.label, value }];
}

function withLinkedRecord(options, form, value) {
  return withSavedLink(
    options,
    { id: form._linkedRecordId, label: form._linkedRecordLabel },
    value
  );
}

/** What a read-only link shows: the record's own name, and never its id. */
function linkedRecordName(options, form, value) {
  if (!value) {
    return "";
  }
  const { _linkedRecordId: id, _linkedRecordLabel: label } = form;
  const listed = options.find((option) => option.value === value)?.label;
  return listed || (value === id && label) || "Current record (not in this list)";
}

const NAMED_ONLY = "named-only";

/**
 * A person saved on the record can be missing from `options`: the list is loading, they have left,
 * or they never had a staff record. The field then still reads as that person's saved name.
 */
function personChoice(options, { id, name }) {
  const value = id || (name ? NAMED_ONLY : "");
  if (!name || options.some((option) => option.value === value)) {
    return { options, value };
  }
  return { options: [...options, { disabled: true, label: name, value }], value };
}

function linkedTravellerOptions(travellers, jobCardId) {
  const availableTravellers = travellers ?? [];
  const rows = jobCardId
    ? availableTravellers.filter((traveller) => traveller.jobCardId === jobCardId)
    : availableTravellers;
  return [
    { label: jobCardId ? "Unassigned" : "Select job card first…", value: "" },
    ...rows.map((traveller) => ({
      label: `${traveller.fullName} - ${traveller.jobCode}`,
      value: traveller.id,
    })),
  ];
}

/**
 * The series of the chosen Job Card. A saved series that is not in `batches` stays selected and is
 * named by the label its row carried, so a list that is loading or partial never reads as Unbatched.
 */
function travelBatchSelectOptions(batches, form, { loading = false } = {}) {
  const { _savedTravelBatch: saved, jobCardId, travelBatchId } = form;
  const options = [
    { label: jobCardId ? "Unbatched" : "Select job card first…", value: "" },
    ...batches.map((batch) => ({
      label: batch.batchReference || batch.batchCode || batch.id,
      value: batch.id,
    })),
  ];
  if (travelBatchId && !options.some((option) => option.value === travelBatchId)) {
    const savedLabel = saved?.id === travelBatchId ? saved.label : "";
    const unnamedLabel = loading ? "Loading series…" : "Current series (not in this list)";
    options.push({ disabled: true, label: savedLabel || unnamedLabel, value: travelBatchId });
  } else if (loading) {
    options.push({ disabled: true, label: "Loading series…", value: "loading" });
  }
  return options;
}

function linkedPnrOptions(pnrs, jobCardId) {
  const availablePnrs = pnrs ?? [];
  const rows = jobCardId
    ? availablePnrs.filter((pnr) => pnr.jobCardId === jobCardId)
    : availablePnrs;
  return [
    { label: jobCardId ? "No PNR" : "Select job card first…", value: "" },
    ...rows.map((pnr) => ({
      label: `${pnr.pnrCode} - ${pnr.route}`,
      value: pnr.id,
    })),
  ];
}

function applyJobCardLink(form, job, modal, { onlyEmpty = false } = {}) {
  if (!job) {
    return {};
  }

  const patch = { jobCardId: job.id };
  const set = (field, value) => {
    if (value === undefined || value === null || value === "") {
      return;
    }
    if (onlyEmpty && form[field]) {
      return;
    }
    patch[field] = value;
  };

  if (modal === "traveller") {
    set("travelDate", job.travelStartDate);
  }
  if (modal === "hotel") {
    set("checkInDate", job.travelStartDate);
    set("checkOutDate", job.travelEndDate);
    set("city", job.destination);
  }
  if (modal === "expense") {
    set("tourManagerName", job.tourManagerName);
  }
  if (modal === "travelBatch") {
    set("destination", job.destination);
    set("confirmedPax", String(job.confirmedPax ?? ""));
    set("roomCount", String(job.roomCount ?? ""));
    set("travelStartDate", job.travelStartDate);
    set("travelEndDate", job.travelEndDate);
    set("contractingOwnerId", job.contractingOwnerId);
    set("contractingOwnerName", job.contractingOwnerName);
    set("operationsOwnerId", job.operationsOwnerId);
    set("operationsOwnerName", job.operationsOwnerName);
    set("ticketingOwnerId", job.ticketingOwnerId);
    set("ticketingOwnerName", job.ticketingOwnerName);
    set("tourManagerName", job.tourManagerName);
    set("status", job.status || "Open");
  }

  return patch;
}

function applyTravellerLink(form, traveller, modal, { onlyEmpty = false } = {}) {
  if (!traveller) {
    return { travellerId: "" };
  }

  const patch = { travellerId: traveller.id };
  const set = (field, value) => {
    if (value === undefined || value === null || value === "") {
      return;
    }
    if (onlyEmpty && form[field]) {
      return;
    }
    patch[field] = value;
  };

  if (traveller.jobCardId) {
    set("jobCardId", traveller.jobCardId);
  }
  if (modal === "traveller") {
    set("travelBatchId", traveller.travelBatchId || "");
  }
  if (modal === "ticket") {
    set("paymentType", traveller.paymentType);
    set("foodPreference", traveller.foodPreference);
  }

  return patch;
}

function applyPnrLink(form, pnr, _modal, { onlyEmpty = false } = {}) {
  if (!pnr) {
    return { pnrId: "" };
  }

  const patch = { pnrId: pnr.id };
  if (pnr.jobCardId && !(onlyEmpty && form.jobCardId)) {
    patch.jobCardId = pnr.jobCardId;
  }
  return patch;
}

function applyQueryLink(form, query, { onlyEmpty = false } = {}) {
  if (!query?.id) {
    return {};
  }

  const patch = { queryId: query.id };
  // Only the immutable offer supplies the creation margin, including an explicit zero.
  patch.approxMargin = String(query.confirmedOffer?.approxMargin ?? "");
  const set = (field, value) => {
    if (value === undefined || value === null || value === "") {
      return;
    }
    if (onlyEmpty && form[field]) {
      return;
    }
    patch[field] = value;
  };

  set("clientName", query.clientName);
  set("destination", query.destination || "");
  set("confirmedPax", String(query.paxCount || 1));
  set("travelStartDate", query.travelStartDate || "");
  set("travelEndDate", query.travelEndDate || "");
  set("paxCount", String(query.paxCount || 1));
  set("budgetAmount", query.budgetAmount ? String(query.budgetAmount) : "");
  set(
    "landCostPerPax",
    query.contractingLandCost === null ? "" : String(query.contractingLandCost)
  );
  set(
    "airfarePerPax",
    query.contractingAirlinesCost === null ? "" : String(query.contractingAirlinesCost)
  );
  set(
    "visaCostPerPax",
    query.contractingVisaCost === null ? "" : String(query.contractingVisaCost)
  );
  if (query.confirmedOffer) {
    patch.confirmedPax = String(query.confirmedOffer.confirmedPax);
    patch.destination = query.confirmedOffer.destination;
    patch.travelStartDate = query.confirmedOffer.travelStartDate;
    patch.travelEndDate = query.confirmedOffer.travelEndDate;
    patch.landCostPerPax = String(query.confirmedOffer.landCostPerPax);
    patch.airfarePerPax = String(query.confirmedOffer.airfarePerPax);
    patch.visaCostPerPax = String(query.confirmedOffer.visaCostPerPax);
    patch.sellingPricePerPax = String(query.confirmedOffer.sellingPricePerPax);
    patch.profitPerPax = String(query.confirmedOffer.profitPerPax);
  }
  return patch;
}

const PROPOSAL_COSTS = ["landCostPerPax", "airfarePerPax", "visaCostPerPax"];

/**
 * A proposal takes its client and costs from its first Query. When another Query comes first, its
 * values replace the ones the last Query filled in, and never one a person typed. A new proposal
 * is always stored under its Query's client, so only a saved one can keep a typed client.
 */
function applyProposalQueryLink(form, lastQuery, query) {
  const lastLink = applyQueryLink({}, lastQuery);
  const typed = new Set(
    [...PROPOSAL_COSTS, form.entityId ? "clientName" : ""].filter(
      (field) => form[field] && form[field] !== lastLink[field]
    )
  );
  return Object.fromEntries(
    Object.entries(applyQueryLink(form, query)).filter(([field]) => !typed.has(field))
  );
}

function applyStaffLink(staffId, member, modal) {
  const patch = { staffId: staffId || "" };
  if (!member) {
    return modal === "tourManager" ? { ...patch, tourManagerName: "" } : patch;
  }
  if (modal === "tourManager") {
    patch.tourManagerName = member.name;
    patch.staffEmail = member.email || "";
    patch.paidBy = member.mobile || "";
  }
  return patch;
}

function applyVisaRecordLink(form, visa, { onlyEmpty = false } = {}) {
  if (!visa?.id) {
    return {};
  }

  // Save writes these onto the chosen record, so its blanks must replace the last record's values.
  const own = {
    appointmentDate: visa.appointmentDate || "",
    notes: visa.notes || "",
    visaStatus: visa.status || "",
  };
  const patch = { visaRecordId: visa.id };
  for (const [field, value] of Object.entries(own)) {
    if (!(onlyEmpty && (form[field] || !value))) {
      patch[field] = value;
    }
  }
  return patch;
}

/**
 * A new record's fields can still hold what its last link filled in. Those the next link has no
 * value for go back to how the form starts. What a person typed stays, and so does a saved record.
 */
function withoutLastLink(form, lastLink, patch) {
  const next = { ...patch };
  for (const [field, value] of Object.entries(lastLink)) {
    if (!form.entityId && value && form[field] === value && !(field in patch)) {
      next[field] = INITIAL_FORM[field] ?? "";
    }
  }
  return next;
}

const flightFill = (flight) =>
  flight ? { airline: flight.airline, route: flightStops(flight) } : {};

/**
 * Choosing a flight fills in Airline and Route where they are blank or still hold what the last
 * flight filled in, and never over what a person typed. `_flightFill` is what flights have filled
 * in so far; a saved PNR opens without it, and there it is what its saved flight would fill in.
 * Without a flight a new PNR loses those values again, and a saved one keeps them.
 */
function applyFlightLink(form, flights, flightGroupId) {
  const flightWith = (id) => flights.find((flight) => flight.id === id);
  const last = form._flightFill ?? flightFill(flightWith(form.flightGroupId));
  const next = flightFill(flightWith(flightGroupId));
  const patch = { flightGroupId: flightGroupId || "" };
  const filled = {};
  for (const field of ["airline", "route"]) {
    const open = !form[field] || form[field] === last[field];
    const value = next[field] || (form.entityId && form[field]) || "";
    if (open) {
      patch[field] = value;
    }
    if (open && value) {
      filled[field] = value;
    }
  }
  return { ...patch, _flightFill: filled };
}

const changesJobCard = (previous, next) => (previous.jobCardId || "") !== (next.jobCardId || "");

/** A Travel Batch belongs to one Job Card, so choosing another Job Card always leaves it. */
function reconcileTravelBatchSelection(previous, next) {
  const keptBatch = next.travelBatchId && next.travelBatchId === previous.travelBatchId;
  return keptBatch && changesJobCard(previous, next) ? { travelBatchId: "" } : {};
}

/**
 * Clears the links that depended on the Job Card the person just changed. While the Job Card stays
 * the same nothing is cleared: a linked record missing from a loaded list says nothing about the
 * link, because that list can be loading, filtered or one page long.
 */
function reconcileLinkedSelections(previous, next, { pnrs, travellers }) {
  if (!changesJobCard(previous, next)) {
    return {};
  }
  const patch = reconcileTravelBatchSelection(previous, next);
  if (next.flightGroupId) {
    Object.assign(patch, applyFlightLink(next, [], ""));
  }
  for (const [field, rows] of [
    ["travellerId", travellers],
    ["pnrId", pnrs],
  ]) {
    const kept = next[field] && next[field] === previous[field];
    if (kept && !rows.some((row) => row.id === next[field] && row.jobCardId === next.jobCardId)) {
      patch[field] = "";
    }
  }
  return patch;
}

export {
  applyFlightLink,
  applyJobCardLink,
  applyPnrLink,
  applyProposalQueryLink,
  applyQueryLink,
  applyStaffLink,
  applyTravellerLink,
  applyVisaRecordLink,
  jobCardSelectOptions,
  linkedPnrOptions,
  linkedRecordName,
  linkedTravellerOptions,
  personChoice,
  reconcileLinkedSelections,
  reconcileTravelBatchSelection,
  travelBatchSelectOptions,
  withLinkedRecord,
  withoutLastLink,
  withSavedLink,
};
