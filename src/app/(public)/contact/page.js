import { redirect } from "next/navigation";
import { Suspense } from "react";
import ModernContactForm, { ContactPrefill } from "@/components/ui/ModernContactForm";
import { socialMetadata } from "@/data/socialCards";
import {
  ACCOUNT_DELETION_HREF,
  getContactIntentPrefill,
  isLegacyAccountDeletionIntent,
  resolveContactDestination,
  resolveContactIntent,
  resolveTripPlace,
} from "@/lib/public/contactIntent";
import ContactPageClient from "./page.client";

const DESCRIPTION =
  "Contact Citius for any inquiries or bookings. Our team is here to help you with your travel needs.";
const TITLE = "Contact Citius | Get in Touch";

export const generateMetadata = () => ({
  description: DESCRIPTION,
  title: TITLE,
  ...socialMetadata("contact", {
    description: DESCRIPTION,
    path: "/contact",
    title: "Contact Citius Holidays | Get in touch",
  }),
});

const GENERAL_ENQUIRY = getContactIntentPrefill(null, "");

/** The place an address may fill in. From Home only the places shown there count. */
function destinationFor(contactIntent, value) {
  if (contactIntent === "trip-like-this") {
    return resolveTripPlace(value);
  }
  return contactIntent === "event-photo-booth" ? resolveContactDestination(value) : "";
}

async function PrefillFromAddress({ searchParams }) {
  const query = await searchParams;
  if (isLegacyAccountDeletionIntent(query?.intent)) {
    redirect(ACCOUNT_DELETION_HREF);
  }
  const contactIntent = resolveContactIntent(query?.intent);

  const destination = destinationFor(contactIntent, query?.destination);
  return (
    <ContactPrefill
      initialValues={getContactIntentPrefill(contactIntent, destination)}
      intent={contactIntent}
    />
  );
}

/**
 * The whole page, its form included, is in the static shell for direct visits and client navigations
 * alike. What the URL query asks for comes later, into the same form: a second form in its place
 * would throw away what somebody typed by then.
 */
export default function ContactPage({ searchParams }) {
  return (
    <ContactPageClient
      form={
        <ModernContactForm
          fromAddress={
            <Suspense fallback={null}>
              <PrefillFromAddress searchParams={searchParams} />
            </Suspense>
          }
          initialValues={GENERAL_ENQUIRY}
        />
      }
    />
  );
}
