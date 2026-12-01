import { ArrowUpRight, ExternalLink, Star } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { BANNER_CARD_SECONDARY } from "@/components/ui/PublicBannerCard";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import { toYoutubeEmbedUrl } from "@/data/trails";

function Reviews({ testimonials }) {
  if (!testimonials?.length) {
    return null;
  }
  return (
    <section aria-labelledby="trail-reviews-title">
      <h2 className={PUBLIC_SECTION_TITLE} id="trail-reviews-title">
        Reviews
      </h2>
      <div className="mt-12 grid gap-6 md:grid-cols-2">
        {testimonials.map((review) => {
          const rating = review.rating || 5;
          return (
            <figure
              className="flex flex-col rounded-[1.75rem] bg-public-surface p-7 shadow-[0_30px_70px_-46px_rgb(15_23_42/0.45)] ring-1 ring-public-ink/8 sm:p-9"
              key={review.id}
            >
              <p aria-label={`Rated ${rating} out of 5`} className="flex gap-1" role="img">
                {Array.from({ length: rating }, (_, i) => `${review.id}-star-${i + 1}`).map(
                  (starKey) => (
                    <Star
                      aria-hidden="true"
                      className="size-4 fill-citius-orange text-public-orange-ink"
                      key={starKey}
                    />
                  )
                )}
              </p>
              <blockquote className="mt-5 flex-1 text-pretty font-heading text-lg text-public-night leading-relaxed">
                &ldquo;{review.quote}&rdquo;
              </blockquote>
              <figcaption className="mt-6 border-public-ink/10 border-t pt-5">
                <span className="block font-semibold text-base text-public-night">
                  {review.name}
                </span>
                <span className="block text-public-muted text-sm">
                  {review.location}
                  {review.journey ? ` · ${review.journey}` : ""}
                </span>
              </figcaption>
            </figure>
          );
        })}
      </div>
    </section>
  );
}

// Group photographs stay plain photographs here.
function Gallery({ gallery }) {
  if (!gallery?.length) {
    return null;
  }
  return (
    <section aria-labelledby="trail-gallery-title">
      <h2 className={PUBLIC_SECTION_TITLE} id="trail-gallery-title">
        Gallery
      </h2>
      <div className="mt-12 columns-1 gap-4 sm:columns-2 lg:columns-3 [&>*]:mb-4">
        {gallery.map((photo) => (
          <figure
            className="break-inside-avoid overflow-hidden rounded-2xl bg-public-ink/5"
            key={photo.src}
          >
            <Image
              alt={photo.alt || "Yatra photo"}
              className="h-auto w-full"
              height={480}
              sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 28rem"
              src={photo.src}
              width={720}
            />
          </figure>
        ))}
      </div>
    </section>
  );
}

function Film({ media }) {
  const embed = media?.videoUrl ? toYoutubeEmbedUrl(media.videoUrl) : null;
  const hasAr = Boolean(media?.arUrl);
  if (!(embed || hasAr)) {
    return null;
  }
  return (
    <section aria-labelledby="trail-film-title">
      <h2 className={PUBLIC_SECTION_TITLE} id="trail-film-title">
        {embed ? "Trip film" : "AR experience"}
      </h2>
      {embed ? (
        <div className="relative mt-10 aspect-video overflow-hidden rounded-[1.75rem] bg-public-night">
          <iframe
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            className="absolute inset-0 size-full"
            sandbox="allow-scripts allow-popups allow-presentation"
            src={embed}
            title="Trail video"
          />
        </div>
      ) : null}
      {hasAr ? (
        <div className="mt-8">
          <p className="max-w-[60ch] text-base text-public-muted leading-relaxed">
            Open the immersive view on a compatible device (link opens in a new tab).
          </p>
          <a
            className={`${BANNER_CARD_SECONDARY} mt-5 px-6`}
            href={media.arUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            Launch AR
            <ExternalLink aria-hidden="true" className="size-4" />
          </a>
        </div>
      ) : null}
    </section>
  );
}

function Posts({ posts }) {
  if (!posts?.length) {
    return null;
  }
  return (
    <section aria-labelledby="trail-posts-title">
      <h2 className={PUBLIC_SECTION_TITLE} id="trail-posts-title">
        From the blog
      </h2>
      <ul className="mt-10 divide-y divide-public-ink/10 border-public-ink/10 border-y">
        {posts.map((post) => (
          <li key={post.slug}>
            <Link
              className="group flex min-h-16 items-center justify-between gap-6 py-5 focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2"
              href={`/blog/${post.slug}`}
            >
              <span className="font-heading font-medium text-lg text-public-night transition-colors duration-150 group-hover:text-public-blue">
                {post.title}
              </span>
              <ArrowUpRight aria-hidden="true" className="size-5 shrink-0 text-public-orange-ink" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What yatris said, the trip photographs, and any film or posts for this trail. */
export default function TrailStories({ trail, testimonials, relatedBlogPosts }) {
  const hasAny =
    testimonials?.length > 0 ||
    trail.gallery?.length > 0 ||
    Boolean(trail.media) ||
    relatedBlogPosts?.length > 0;
  if (!hasAny) {
    return null;
  }
  return (
    <div className="relative isolate py-20 lg:py-28">
      <div
        aria-hidden="true"
        className={`${PUBLIC_PAPER_TEXTURE} -z-10 [mask-image:linear-gradient(to_bottom,black,transparent_60%)]`}
      />
      <div className={`${PUBLIC_FRAME} space-y-24 lg:space-y-32`}>
        <Reviews testimonials={testimonials} />
        <Gallery gallery={trail.gallery} />
        <Film media={trail.media} />
        <Posts posts={relatedBlogPosts} />
      </div>
    </div>
  );
}
