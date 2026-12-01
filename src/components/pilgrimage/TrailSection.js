import { getTrailTestimonials } from "@/data/trails";
import TrailBeforeYouGo from "./trailDetail/TrailBeforeYouGo";
import TrailBooking from "./trailDetail/TrailBooking";
import TrailOverview from "./trailDetail/TrailOverview";
import TrailPackage from "./trailDetail/TrailPackage";
import TrailRoute from "./trailDetail/TrailRoute";
import TrailSites from "./trailDetail/TrailSites";
import TrailStories from "./trailDetail/TrailStories";
import { trailArt } from "./trailDetail/trailArt";

const EMPTY_RELATED_BLOG_POSTS = [];

/**
 * Everything under the trail hero, in reading order: the departure card and overview, the route
 * day by day, the sacred sites, the package, what to know before going, what yatris said, and the
 * booking band. A section with no data for this trail renders nothing, so a coming-soon trail reads
 * as its overview and a way to register interest.
 */
export default function TrailSection({ trail, relatedBlogPosts = EMPTY_RELATED_BLOG_POSTS }) {
  if (!trail) {
    return null;
  }
  const art = trailArt(trail);
  const testimonials =
    trail.testimonials?.length > 0 ? trail.testimonials : getTrailTestimonials(trail);

  return (
    <>
      <TrailOverview trail={trail} />
      <TrailRoute bandSrc={art.band} trail={trail} />
      <TrailSites highlights={trail.highlights} />
      <TrailPackage banners={art.banners} trail={trail} />
      <TrailBeforeYouGo trail={trail} />
      <TrailStories relatedBlogPosts={relatedBlogPosts} testimonials={testimonials} trail={trail} />
      <TrailBooking trail={trail} />
    </>
  );
}
