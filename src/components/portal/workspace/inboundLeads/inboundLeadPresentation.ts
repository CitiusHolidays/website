import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export type InboundLead = FunctionReturnType<
  typeof api.crm.inboundQueryIntents.list
>["page"][number];

export const DISMISSAL_OPTIONS = [
  { label: "Not qualified", value: "not_qualified" },
  { label: "Duplicate enquiry", value: "duplicate_enquiry" },
  { label: "Unable to reach", value: "unable_to_reach" },
] as const;

type LeadListArguments = typeof api.crm.inboundQueryIntents.list._args;

export interface InboundLeadFilters {
  source: "" | NonNullable<LeadListArguments["source"]>;
  status: "" | NonNullable<LeadListArguments["status"]>;
}

/** An empty value is each filter's starting choice, so only a changed one shows as a chip. */
export const INBOUND_FILTERS = [
  {
    field: "status",
    label: "Status",
    options: [
      { label: "Pending", value: "" },
      { label: "Converted", value: "converted" },
      { label: "Dismissed", value: "dismissed" },
    ],
  },
  {
    field: "source",
    label: "Source",
    options: [
      { label: "All sources", value: "" },
      { label: "Website", value: "Website" },
      { label: "Citius Concierge", value: "Citius Concierge" },
      { label: "Sacred Bharat", value: "Sacred Bharat" },
    ],
  },
];

const RECEIVED_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "UTC",
  year: "numeric",
});

export function formatReceived(value: number | null | undefined): string | null {
  return value ? RECEIVED_FORMATTER.format(new Date(value)) : null;
}

export function recordedOutcomeCopy({
  dismissalReason,
  status,
  triagedAt,
}: Pick<InboundLead, "dismissalReason" | "status" | "triagedAt">): string {
  const label = DISMISSAL_OPTIONS.find(({ value }) => value === dismissalReason)?.label;
  const reason = dismissalReason ? ` Reason: ${label ?? dismissalReason}.` : "";
  const date = triagedAt
    ? ` Outcome recorded: ${formatReceived(triagedAt)}.`
    : " Outcome date unavailable for this legacy record.";
  return `This lead is already ${status}. It cannot be triaged again.${reason}${date}`;
}
