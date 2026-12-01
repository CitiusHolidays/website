import { redirect } from "next/navigation";
import { Suspense } from "react";
import ModernContactForm from "@/components/ui/ModernContactForm";
import {
  ACCOUNT_DELETION_HREF,
  getContactIntentPrefill,
  isLegacyAccountDeletionIntent,
  resolveContactDestination,
  resolveContactIntent,
} from "@/lib/public/contactIntent";
import ContactPageClient from "./page.client";

export const generateMetadata = () => ({
  description:
    "Contact Citius for any inquiries or bookings. Our team is here to help you with your travel needs.",
  title: "Contact Citius | Get in Touch",
});

const GENERAL_ENQUIRY = getContactIntentPrefill(null, "");

async function ContactFormForIntent({ searchParams }) {
  const query = await searchParams;
  if (isLegacyAccountDeletionIntent(query?.intent)) {
    redirect(ACCOUNT_DELETION_HREF);
  }
  const contactIntent = resolveContactIntent(query?.intent);

  const destination =
    contactIntent === "event-photo-booth" ? resolveContactDestination(query?.destination) : "";
  return (
    <ModernContactForm
      initialValues={getContactIntentPrefill(contactIntent, destination)}
      key={`${contactIntent ?? "general"}:${destination}`}
    />
  );
}

/**
 * Only the form reads the URL query, so the hero, offices, and the brief guidance are in the static
 * shell for direct visits and client navigations alike. Until the query resolves, the form shows
 * the general enquiry it shows for most visits.
 */
export default function ContactPage({ searchParams }) {
  return (
    <ContactPageClient
      form={
        <Suspense fallback={<ModernContactForm initialValues={GENERAL_ENQUIRY} />}>
          <ContactFormForIntent searchParams={searchParams} />
        </Suspense>
      }
    />
  );
}
