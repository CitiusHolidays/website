"use client";

import PublicPlanningCta from "@/components/ui/PublicPlanningCta";
import ServiceList from "./ServiceList";
import ServicesHero from "./ServicesHero";

export default function ServicesPage() {
  return (
    <>
      <ServicesHero />
      <ServiceList />
      <PublicPlanningCta />
    </>
  );
}
