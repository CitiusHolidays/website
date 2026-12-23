"use client";

import { FormNote, Input, Select } from "@/components/portal/PortalModalForm";
import { linkedRecordName, withLinkedRecord } from "@/lib/portal/entityModalLinks";
import { EntityModalFieldSection } from "./EntityModalFieldSection";

const OFFER_NOTICES = {
  loading: {
    text: "Loading the immutable Confirmed Offer…",
  },
  missing: {
    text: "This Query has no Confirmed Offer. Sales must confirm an exact handed-off Proposal revision before Accounts can open a Job Card.",
    tone: "danger",
  },
};

function confirmedQueryOptions(queries) {
  return [
    { label: "Select confirmed query…", value: "" },
    ...queries.reduce((options, q) => {
      if (q.salesStatus === "Order Confirmed" || q.contractingStatus === "Order Confirmed") {
        options.push({
          label: `${q.queryCode} - ${q.clientName}`,
          value: q.id,
        });
      }
      return options;
    }, []),
  ];
}

function confirmedProposalLabel(proposals, { _linkedProposalCode, proposalId }) {
  const confirmedProposal = proposals.find(
    (proposal) => String(proposal.id) === String(proposalId)
  );
  if (confirmedProposal) {
    return `${confirmedProposal.proposalCode} - revision ${confirmedProposal.proposalRevision}`;
  }
  return proposalId ? _linkedProposalCode || "Current record (not in this list)" : "";
}

/** Shown only while a new Job Card waits on, or lacks, the query's Confirmed Offer. */
function ConfirmedOfferNotice({ form, state }) {
  if (form.entityId || !form.queryId || form._confirmedOfferState !== state) {
    return null;
  }
  const notice = OFFER_NOTICES[state];
  return <FormNote tone={notice.tone}>{notice.text}</FormNote>;
}

function JobCardCommercialFields({ form }) {
  const creationOfferReady = form._confirmedOfferState === "ready";
  return (
    <EntityModalFieldSection
      description="Commercial amounts come from the Confirmed Offer and cannot be changed on the Job Card."
      readOnly
      title="Commercial amounts"
    >
      <Input
        label="Land Cost per Person"
        readOnly
        type="number"
        value={form.landCostPerPax ?? ""}
      />
      <Input label="Airfare per Person" readOnly type="number" value={form.airfarePerPax ?? ""} />
      <Input
        label="Visa Cost per Person"
        readOnly
        type="number"
        value={form.visaCostPerPax ?? ""}
      />
      <Input
        label="Selling Price per Person (pre-tax)"
        readOnly
        type="number"
        value={form.sellingPricePerPax ?? ""}
      />
      <Input
        label="Profit per Person (pre-tax)"
        readOnly
        type="number"
        value={form.entityId || creationOfferReady ? form.profitPerPax : ""}
      />
      {!form.entityId && (
        <Input
          label="Approx. Margin (INR)"
          readOnly
          type="number"
          value={creationOfferReady ? (form.approxMargin ?? "") : ""}
        />
      )}
    </EntityModalFieldSection>
  );
}

export function EntityModalJobCardFields({
  modal,
  form,
  updateForm,
  queries,
  proposals,
  handleJobQuerySelect,
}) {
  if (modal !== "jobCard") {
    return null;
  }
  return (
    <>
      <EntityModalFieldSection title="Confirmed offer">
        {form.entityId ? (
          <Input
            label="Confirmed Query"
            readOnly
            value={linkedRecordName(confirmedQueryOptions(queries), form, form.queryId)}
          />
        ) : (
          <Select
            fieldKey="queryId"
            label="Confirmed Query"
            onChange={handleJobQuerySelect}
            options={withLinkedRecord(confirmedQueryOptions(queries), form, form.queryId)}
            required
            value={form.queryId}
          />
        )}
        <Input
          label="Confirmed Proposal"
          readOnly
          value={confirmedProposalLabel(proposals, form)}
        />
        <ConfirmedOfferNotice form={form} state="loading" />
        <ConfirmedOfferNotice form={form} state="missing" />
      </EntityModalFieldSection>
      <EntityModalFieldSection title="Trip">
        <Input
          formField="clientName"
          label="Client"
          onChange={updateForm}
          value={form.clientName}
        />
        <Input
          formField="confirmedPax"
          label="Confirmed Pax"
          onChange={updateForm}
          type="number"
          value={form.confirmedPax}
        />
        <Input
          formField="roomCount"
          label="Room Count"
          onChange={updateForm}
          type="number"
          value={form.roomCount}
        />
        <Input
          formField="destination"
          label="Destination"
          onChange={updateForm}
          value={form.destination}
        />
        <Input
          formField="travelStartDate"
          label="Travel Start"
          onChange={updateForm}
          type="date"
          value={form.travelStartDate}
        />
        <Input
          formField="travelEndDate"
          label="Travel End"
          onChange={updateForm}
          type="date"
          value={form.travelEndDate}
        />
      </EntityModalFieldSection>
      <JobCardCommercialFields form={form} />
    </>
  );
}
