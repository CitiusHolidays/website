export const PROPOSAL_HANDOFF_TO_SALES_ERROR =
  "Enter selling price and cost price on the proposal before sending it to Sales.";

function proposalCostPrice(form) {
  if (form.costPrice !== "" && form.costPrice !== null && form.costPrice !== undefined) {
    return Number(form.costPrice);
  }
  return (
    Math.max(Number(form.landCostPerPax) || 0, 0) +
    Math.max(Number(form.airfarePerPax) || 0, 0) +
    Math.max(Number(form.visaCostPerPax) || 0, 0)
  );
}

export function isProposalPricingComplete(form) {
  return Number(form.sellingPrice) > 0 && proposalCostPrice(form) > 0;
}
