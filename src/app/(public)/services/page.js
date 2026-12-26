import { socialMetadata } from "@/data/socialCards";
import ServicesPageClient from "./page.client";

const DESCRIPTION =
  "MICE, visa assistance, event management, branding, sporting hospitality, and pilgrimage routes from Citius Holidays.";

export const generateMetadata = () => ({
  description: DESCRIPTION,
  title: "Services",
  ...socialMetadata("services", {
    description: DESCRIPTION,
    path: "/services",
    title: "Travel and event services",
  }),
});

export default function ServicesPage() {
  return <ServicesPageClient />;
}
