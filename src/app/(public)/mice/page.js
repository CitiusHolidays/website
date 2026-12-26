import { socialMetadata } from "@/data/socialCards";
import { cachedSanityFetch } from "@/sanity/cachedFetch";
import { GALLERY_DOCUMENT_QUERY } from "@/sanity/queries/gallery";
import MicePageClient from "./page.client";

const DESCRIPTION =
  "Citius plans meetings, incentives, conferences, and exhibitions around your brief. Request a proposal from one accountable team.";
const TITLE = "MICE programmes planned around your brief";

export const generateMetadata = () => ({
  description: DESCRIPTION,
  title: TITLE,
  ...socialMetadata("mice", {
    description: DESCRIPTION,
    path: "/mice",
    title: TITLE,
  }),
});

export default async function MicePage() {
  const data = await cachedSanityFetch(GALLERY_DOCUMENT_QUERY, {}, ["gallery"]);
  return <MicePageClient images={data?.images || []} />;
}
