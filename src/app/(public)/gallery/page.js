import { socialMetadata } from "@/data/socialCards";
import { cachedSanityFetch } from "@/sanity/cachedFetch";
import { GALLERY_DOCUMENT_QUERY } from "@/sanity/queries/gallery";
import GalleryPageClient from "./page.client";

const DESCRIPTION = "Photos from Citius MICE programmes, corporate events, and travel routes.";

export const generateMetadata = () => ({
  description: DESCRIPTION,
  title: "Gallery",
  ...socialMetadata("gallery", {
    description: DESCRIPTION,
    path: "/gallery",
    title: "Gallery",
  }),
});

export default async function GalleryPage() {
  const data = await cachedSanityFetch(GALLERY_DOCUMENT_QUERY, {}, ["gallery"]);
  return <GalleryPageClient images={data?.images || []} />;
}
