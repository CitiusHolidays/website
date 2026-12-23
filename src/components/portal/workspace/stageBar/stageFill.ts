/** Greys from first contact on; green only where the work is won. Names of both pipelines. */
const STAGE_FILL = new Map([
  ["Confirmation", "bg-portal-success"],
  ["Inquiry", "bg-brand-dark"],
  ["Lost", "bg-brand-border"],
  ["Negotiation", "bg-portal-control"],
  ["Order Confirmed", "bg-portal-success"],
  ["Order Lost", "bg-brand-border"],
  ["Proposal", "bg-brand-muted"],
  ["Proposal in progress", "bg-brand-muted"],
  ["Query Received", "bg-brand-dark"],
]);

export function stageFill(stage: string) {
  return STAGE_FILL.get(stage) ?? "bg-portal-control";
}
