import { PUBLIC_COMPANY_STATS } from "@/data/publicCompanyFacts";
import { socialMetadata } from "@/data/socialCards";
import AboutPageClient from "./page.client";

const years = PUBLIC_COMPANY_STATS.find((stat) => stat.label === "Years in Business")?.value;

const DESCRIPTION = `Citius Holidays — ${years} years in MICE and corporate travel. Meet the team, read our mission, and learn how we work.`;
const TITLE = `About Citius | ${years} Years in Travel`;

export const generateMetadata = () => ({
  description: DESCRIPTION,
  title: TITLE,
  ...socialMetadata("about", {
    description: DESCRIPTION,
    path: "/about",
    title: `About Citius Holidays | ${years} years in travel`,
  }),
});

export default function AboutPage() {
  return <AboutPageClient />;
}
