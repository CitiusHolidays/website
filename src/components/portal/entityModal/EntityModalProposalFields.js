"use client";

import { formatMoney } from "@convex/lib/money";
import {
  FormFact,
  Input,
  MultiSelect,
  proposalCostPerPax,
  Textarea,
} from "@/components/portal/PortalModalForm";
import { proposalLinkedQueryOptions } from "@/lib/portal/proposalLinkedQueryOptions";
import { EntityModalFieldSection } from "./EntityModalFieldSection";

export function EntityModalProposalFields({
  modal,
  disabled = false,
  form,
  updateForm,
  queries,
  proposals,
  handleProposalQuerySelect,
  queryFinder,
}) {
  let selectedQueryIds = [];
  if (Array.isArray(form.queryIds)) {
    selectedQueryIds = form.queryIds;
  } else if (form.queryId) {
    selectedQueryIds = [form.queryId];
  }
  const linkedQueryOptions = proposalLinkedQueryOptions(
    queries,
    proposals,
    selectedQueryIds,
    form.entityId
  );
  const costPerPax = proposalCostPerPax(
    form.landCostPerPax,
    form.airfarePerPax,
    form.visaCostPerPax
  );
  // The server stores a new proposal under its Query's client, whatever the form sends.
  const clientComesFromQuery = !form.entityId && selectedQueryIds.length > 0;
  const paxCount = Math.max(Number(form.paxCount) || 1, 1);

  return (
    <>
      {modal === "proposal" && (
        <>
          <EntityModalFieldSection title="Linked trip">
            <MultiSelect
              disabled={disabled}
              fieldKey="queryIds"
              finder={queryFinder}
              label="Linked Queries"
              onChange={handleProposalQuerySelect}
              options={linkedQueryOptions.map((q) => ({
                label: `${q.queryCode} - ${q.clientName}`,
                value: q.id,
              }))}
              value={selectedQueryIds}
            />
            <Input
              formField="clientName"
              help={clientComesFromQuery ? "Taken from the linked Query." : ""}
              label="Client Name"
              onChange={updateForm}
              readOnly={clientComesFromQuery}
              value={form.clientName}
            />
          </EntityModalFieldSection>
          <EntityModalFieldSection title="Costs and selling price">
            <Input
              formField="landCostPerPax"
              label="Land Cost/Pax"
              onChange={updateForm}
              type="number"
              value={form.landCostPerPax}
            />
            <Input
              formField="airfarePerPax"
              label="Airfare/Pax"
              onChange={updateForm}
              type="number"
              value={form.airfarePerPax}
            />
            <Input
              formField="visaCostPerPax"
              label="Visa Cost/Pax"
              onChange={updateForm}
              type="number"
              value={form.visaCostPerPax}
            />
            <Input
              formField="sellingPrice"
              label="Selling Price per Person (pre-tax)"
              onChange={updateForm}
              type="number"
              value={form.sellingPrice}
            />
            <Input
              formField="taxRate"
              label="Tax (%)"
              min="0"
              onChange={updateForm}
              placeholder="e.g. 5, 18, or custom"
              step="0.01"
              type="number"
              value={form.taxRate}
            />
            <FormFact
              detail={`Trip total: ${formatMoney(costPerPax * paxCount)} (${paxCount} pax)`}
              label="Cost Price (CP) per person"
              value={formatMoney(costPerPax)}
            />
          </EntityModalFieldSection>
          <EntityModalFieldSection title="Itinerary">
            <Textarea
              formField="itinerarySummary"
              label="Itinerary Summary"
              onChange={updateForm}
              value={form.itinerarySummary}
            />
          </EntityModalFieldSection>
        </>
      )}
    </>
  );
}
