"use client";

import { api } from "@convex/_generated/api";
import {
  ContractingCostFields,
  FormNote,
  Input,
  isQueryConfirmed,
  Select,
} from "@/components/portal/PortalModalForm";
import {
  CONTRACTING_STATUS_SELECT_OPTIONS,
  LOST_REASONS,
  PORTAL_PERMISSIONS as P,
  SALES_DECISION_OPTIONS,
} from "@/lib/portal/constants";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { EntityModalFieldSection } from "./EntityModalFieldSection";

function salesDecisionProfitPerPax(form) {
  const selling = Number(form.sellingPricePerPax) || 0;
  const costs =
    (Number(form.landCostPerPax) || 0) +
    (Number(form.airfarePerPax) || 0) +
    (Number(form.visaCostPerPax) || 0);
  return selling - costs;
}

/** Read by Query, only while this field is on screen: a loaded list holds just the newest proposals. */
function AcceptedProposalSelect({ form, patchForm, updateForm }) {
  const { proposalId, queryId } = form;
  const sent = useQuery(api.crm.proposals.listSentForQuery, queryId ? { queryId } : "skip");
  const loading = Boolean(queryId) && sent === undefined;
  const proposals = sent ?? [];
  const chooseProposal = (chosenId) => {
    const proposal = proposals.find((entry) => String(entry.id) === String(chosenId));
    if (!proposal) {
      updateForm("proposalId", chosenId);
      return;
    }
    patchForm({
      airfarePerPax: String(proposal.airfarePerPax ?? ""),
      landCostPerPax: String(proposal.landCostPerPax ?? ""),
      proposalId: chosenId,
      proposalRevision: proposal.proposalRevision,
      sellingPricePerPax: String(proposal.sellingPrice ?? ""),
      visaCostPerPax: String(proposal.visaCostPerPax ?? ""),
    });
  };
  return (
    <Select
      disabled={loading}
      fieldKey="proposalId"
      help={
        sent?.length === 0 ? "Contracting has not sent a proposal to Sales for this query." : ""
      }
      label="Accepted Proposal"
      onChange={chooseProposal}
      options={[
        { label: loading ? "Loading proposals…" : "Select proposal…", value: "" },
        ...proposals.map((proposal) => ({
          label: `${proposal.proposalCode} - revision ${proposal.proposalRevision}`,
          value: proposal.id,
        })),
      ]}
      required
      value={proposalId}
    />
  );
}

export function EntityModalWorkflowFields({ modal, form, updateForm, patchForm, has }) {
  return (
    <>
      {modal === "queryStatus" && (
        <>
          {has(P.MANAGE_QUERIES) && !has(P.MANAGE_CONTRACTING) && (
            <FormNote>
              Sales outcomes are recorded from the Queries list using{" "}
              <strong>Sales Decision</strong> (proposal discussion, revision, confirm, or lost).
            </FormNote>
          )}
          {has(P.MANAGE_CONTRACTING) && (
            <Select
              formField="contractingStatus"
              label="Contracting Status"
              onChange={updateForm}
              options={CONTRACTING_STATUS_SELECT_OPTIONS}
              value={form.contractingStatus}
            />
          )}
          {has(P.MANAGE_CONTRACTING) && (
            <ContractingCostFields form={form} updateForm={updateForm} />
          )}
        </>
      )}
      {modal === "salesDecision" && (
        <>
          <Select
            formField="salesDecision"
            label="Sales Decision"
            onChange={updateForm}
            options={SALES_DECISION_OPTIONS}
            value={form.salesDecision}
          />
          {form.salesDecision === "Order Lost" && (
            <>
              <Select
                formField="lostReason"
                label="Lost Reason"
                onChange={updateForm}
                options={LOST_REASONS}
                value={form.lostReason}
              />
              {form.lostReason === "Other" && (
                <Input
                  formField="lostReasonOther"
                  label="Other Lost Reason"
                  onChange={updateForm}
                  value={form.lostReasonOther}
                />
              )}
            </>
          )}
          {form.salesDecision === "Date/Destination Change Required" && (
            <>
              <Input
                formField="destination"
                label="Destination"
                onChange={updateForm}
                value={form.destination}
              />
              <Input
                formField="travelStartDate"
                label="Travel Start Date"
                onChange={updateForm}
                type="date"
                value={form.travelStartDate}
              />
              <Input
                formField="travelEndDate"
                label="Travel End Date"
                onChange={updateForm}
                type="date"
                value={form.travelEndDate}
              />
              <FormNote>
                Contracting and ticketing teams will be notified to prepare a revised proposal for
                the changed dates or destination.
              </FormNote>
            </>
          )}
          {form.salesDecision === "Order Confirmed" && (
            <>
              <EntityModalFieldSection columns={1} title="Confirmed trip">
                <AcceptedProposalSelect form={form} patchForm={patchForm} updateForm={updateForm} />
                <Input
                  formField="confirmedPax"
                  label="Confirmed Pax"
                  onChange={updateForm}
                  type="number"
                  value={form.confirmedPax}
                />
                <Input
                  formField="destination"
                  label="Destination"
                  onChange={updateForm}
                  value={form.destination}
                />
                <Input
                  formField="travelStartDate"
                  label="Travel Start Date"
                  onChange={updateForm}
                  type="date"
                  value={form.travelStartDate}
                />
                <Input
                  formField="travelEndDate"
                  label="Travel End Date"
                  onChange={updateForm}
                  type="date"
                  value={form.travelEndDate}
                />
              </EntityModalFieldSection>
              <EntityModalFieldSection columns={1} readOnly title="Commercial amounts">
                <Input
                  label="Land Cost per Person"
                  readOnly
                  type="number"
                  value={form.landCostPerPax}
                />
                <Input
                  label="Airfare per Person"
                  readOnly
                  type="number"
                  value={form.airfarePerPax}
                />
                <Input
                  label="Visa Cost per Person"
                  readOnly
                  type="number"
                  value={form.visaCostPerPax}
                />
                <Input
                  label="Selling Price per Person (pre-tax)"
                  readOnly
                  type="number"
                  value={form.sellingPricePerPax}
                />
                <Input
                  label="Profit per Person (pre-tax)"
                  readOnly
                  type="number"
                  value={String(salesDecisionProfitPerPax(form))}
                />
              </EntityModalFieldSection>
            </>
          )}
          {(form.salesDecision === "Order Confirmed" || isQueryConfirmed(form)) && (
            <Input
              formField="approxMargin"
              label="Approx. Margin (INR)"
              onChange={updateForm}
              placeholder="Enter margin after confirmation"
              type="number"
              value={form.approxMargin}
            />
          )}
        </>
      )}
    </>
  );
}
