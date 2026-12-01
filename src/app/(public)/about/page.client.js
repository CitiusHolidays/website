"use client";

import PublicPlanningCta from "@/components/ui/PublicPlanningCta";
import AboutHero from "./AboutHero";
import { AboutBeliefs, AboutDirectors, AboutRecordAndOffices } from "./AboutSections";
import FounderMemorial from "./FounderMemorial";

export default function AboutPage() {
  return (
    <>
      <AboutHero />
      <AboutRecordAndOffices />
      <AboutDirectors />
      <AboutBeliefs />
      <FounderMemorial />
      <PublicPlanningCta />
    </>
  );
}
