import { Suspense } from "react";
import { socialMetadata } from "@/data/socialCards";
import PolicyContent from "./page.client";
import { resolvePolicyView } from "./policyView";

const DESCRIPTION = "Terms & Conditions, Billing Policy, and Privacy Policy for Citius Holidays.";

const TITLES = {
  billing: "Billing Policy",
  privacy: "Privacy Policy",
  terms: "Policies & Terms",
};

export async function generateMetadata({ searchParams }) {
  const query = await searchParams;
  const view = resolvePolicyView(query?.view);
  const title = TITLES[view];
  return {
    description: DESCRIPTION,
    title,
    ...socialMetadata("home", { description: DESCRIPTION, path: "/policies", title }),
  };
}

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
