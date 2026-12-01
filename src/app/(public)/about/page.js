import { PUBLIC_COMPANY_STATS } from "@/data/publicCompanyFacts";
import AboutPageClient from "./page.client";

const years = PUBLIC_COMPANY_STATS.find((stat) => stat.label === "Years in Business")?.value;

export const generateMetadata = () => ({
  description: `Citius Holidays — ${years} years in MICE and corporate travel. Meet the team, read our mission, and learn how we work.`,
  title: `About Citius | ${years} Years in Travel`,
});

export default function AboutPage() {
  return <AboutPageClient />;
}
