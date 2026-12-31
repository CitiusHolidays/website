import { formatDate } from "./bookingEmailContent";

/**
 * What the approved phone template is filled with. The names are the template's own variables, so
 * they change here and in the template together (docs/CUSTOMER_PHONE_MESSAGES.md has its wording).
 * The link's secret is `invite_code`, added when the message leaves and never stored.
 */
export function tripInviteParameters(content: {
  destination: string;
  expiresAt: number;
  firstName: string;
}) {
  return {
    first_name: content.firstName || "there",
    trip: content.destination ? `${content.destination} trip` : "trip with Citius Holidays",
    until: formatDate(new Date(content.expiresAt).toISOString()),
  };
}

export const withInviteCode = (
  parameters: ReturnType<typeof tripInviteParameters>,
  token: string
) => ({ ...parameters, invite_code: token });
