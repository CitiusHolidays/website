import { BOOKING_SUPPORT_EMAIL, formatDate, travelDates } from "./bookingEmailContent";
import { renderTransactionalEmail } from "./transactionalEmail";

/** The email that invites one traveller to their trip in the Citius Holidays app (ADR 0020). */
export interface TripInviteEmailContent {
  /** "" when the trip has no destination yet. */
  destination: string;
  endDate: string;
  expiresAt: number;
  firstName: string;
  startDate: string;
}

/**
 * Stands where the link's secret goes. The outbox keeps a rendered message until it is sent, so
 * that every retry says the same; it keeps this word, and the secret goes in at the provider call.
 */
const TOKEN_PLACEHOLDER = "ADDED-WHEN-SENT";

export function withInviteToken<Message extends { html: string; text: string }>(
  message: Message,
  token: string
): Message {
  return {
    ...message,
    html: message.html.replaceAll(TOKEN_PLACEHOLDER, token),
    text: message.text.replaceAll(TOKEN_PLACEHOLDER, token),
  };
}

export async function renderTripInviteEmail(content: TripInviteEmailContent, siteOrigin: string) {
  const trip = content.destination ? `${content.destination} trip` : "trip with Citius Holidays";
  const until = formatDate(new Date(content.expiresAt).toISOString());
  const rendered = await renderTransactionalEmail({
    action: {
      href: `${siteOrigin}/app/invite#token=${TOKEN_PLACEHOLDER}`,
      label: "Open your trip",
    },
    context: "Citius Holidays",
    details: {
      rows: [
        { label: "Trip", value: content.destination },
        { label: "Travel dates", value: travelDates(content.startDate, content.endDate) },
      ],
      title: "Your trip",
    },
    footer: `If you were not expecting this email, please ignore it or write to ${BOOKING_SUPPORT_EMAIL}.`,
    greeting: content.firstName,
    paragraphs: [
      `You can now see your ${trip} in the Citius Holidays app. Open this email on your phone and tap the button.`,
      `This link is only for you and works once, until ${until}. Please do not forward this email.`,
    ],
    title: "Your trip is in the app",
  });
  return {
    html: rendered.html,
    subject: `Your ${trip} is in the app`,
    text: rendered.text,
  };
}
