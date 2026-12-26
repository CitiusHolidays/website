import { Suspense } from "react";
import { socialMetadata } from "@/data/socialCards";
import PolicyContent from "./page.client";
import { resolvePolicyView } from "./policyView";

const DESCRIPTION =
  "Billing Policy, Payment Gateway Policy, and Terms & Conditions for Citius Holidays.";

export const metadata = {
  description: DESCRIPTION,
  title: "Policies & Terms",
  ...socialMetadata("home", {
    description: DESCRIPTION,
    path: "/policies",
    title: "Policies & Terms",
  }),
};

async function PoliciesPageContent({ searchParams }) {
  const query = await searchParams;
  const activeView = resolvePolicyView(query?.view);

  return (
    <div>
      <PolicyContent activeView={activeView} />
    </div>
  );
}

export default function PoliciesPage({ searchParams }) {
  return (
    <Suspense
      fallback={
        <div
          aria-label="Loading policy"
          className="min-h-[max(100dvh,640px)] bg-public-paper"
          role="status"
        />
      }
    >
      <PoliciesPageContent searchParams={searchParams} />
    </Suspense>
  );
}
