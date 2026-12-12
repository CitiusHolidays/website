import { socialMetadata } from "@/data/socialCards";
import { getTrailsForHub } from "@/data/trails";
import { cachedSanityFetch } from "@/sanity/cachedFetch";
import PilgrimagePageClient from "./page.client";

const DESCRIPTION =
  "2026 Kailash Mansarovar yatra and aerial darshan programmes. Route details, dates, inclusions, and booking from Citius Spiritual Trails.";
const TITLE = "Spiritual Trails - Kailash Mansarovar Yatra";

export const generateMetadata = () => ({
  description: DESCRIPTION,
  title: TITLE,
  ...socialMetadata("pilgrimage", {
    description: DESCRIPTION,
    path: "/pilgrimage",
    title: TITLE,
  }),
});

const IMAGE_ASSET = `asset->{
    _id,
    url
  },
  alt`;

const GALLERY_QUERY = `{
  "perTrail": *[_type == "spiritualTrailGallery"]{
    trailSlug,
    images[]{
      ${IMAGE_ASSET}
    }
  },
  "legacy": *[_type == "spiritualtrails"][0]{
    images[]{
      ${IMAGE_ASSET}
    }
  }.images
}`;

function dedupeImagesByAssetId(items) {
  const seen = new Set();
  return (items || []).filter((item) => {
    const id = item?.asset?._id;
    if (!id) {
      return false;
    }
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
}

function mergeSpiritualTrailImages(data) {
  const slugOrder = getTrailsForHub().map((t) => t.slug);
  const rank = (slug) => {
    const i = slugOrder.indexOf(slug);
    return i === -1 ? slugOrder.length : i;
  };

  const docs = (data?.perTrail || []).toSorted((a, b) => rank(a?.trailSlug) - rank(b?.trailSlug));
  const fromTrails = docs.flatMap((doc) => doc?.images?.filter(Boolean) || []);
  const legacy = data?.legacy?.filter(Boolean) || [];
  return dedupeImagesByAssetId([...fromTrails, ...legacy]);
}

export default async function PilgrimagePage() {
  const data = await cachedSanityFetch(GALLERY_QUERY, {}, ["spiritual"]);
  const images = mergeSpiritualTrailImages(data);
  return <PilgrimagePageClient images={images} />;
}
