import { PortableText } from "@portabletext/react";
import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import JournalByline from "@/components/blog/JournalByline";
import JournalCard from "@/components/blog/JournalCard";
import JournalAmbient from "@/components/blog/JournalCover";
import JournalJsonLd from "@/components/blog/JournalJsonLd";
import JournalMeta from "@/components/blog/JournalMeta";
import JournalPlate from "@/components/blog/JournalPlate";
import JournalPortableText from "@/components/blog/JournalPortableText";
import styles from "@/components/blog/journal.module.css";
import {
  buildBlogPostingJsonLd,
  buildBreadcrumbJsonLd,
  cleanText,
  formatJournalDate,
  getCroppedImageUrl,
  getExcerpt,
  getImageAlt,
  getJournalUpdatedDate,
  getStoryContents,
  isTrailSlug,
  JOURNAL_NAME,
  journalPostUrl,
  SITE_URL,
  withoutRepeatedTitle,
} from "@/components/blog/journalContent";
import PublicPlanningCta from "@/components/ui/PublicPlanningCta";
import { PUBLIC_APP_BLUE, PUBLIC_DOODLE_LAYER, PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { getTrailBySlug } from "@/data/trails";
import { cachedSanityFetch } from "@/sanity/cachedFetch";

const POST_QUERY = `*[_type == "post" && slug.current == $slug][0]{
  _id,
  _createdAt,
  _updatedAt,
  title,
  slug,
  publishedAt,
  mainImage,
  body,
  excerpt,
  relatedTrail,
  author->{
    _id,
    name,
    role,
    office,
    slug,
    image,
    bio
  },
  categories[]->{
    _id,
    title,
    description
  },
  "more": *[_type == "post" && defined(slug.current) && slug.current != $slug]
    |order(coalesce(publishedAt, _createdAt) desc)[0...3]{
      _id,
      _createdAt,
      title,
      slug,
      publishedAt,
      mainImage,
      "wordCount": length(string::split(pt::text(body), " ")),
      author->{name}
    }
}`;

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const post = await cachedSanityFetch(POST_QUERY, { slug }, ["blog"]);

  if (!post) {
    return { title: "Story not found" };
  }

  const imageUrl = getCroppedImageUrl(post.mainImage, 1200, 630);
  const description = getExcerpt(post, 160);
  const url = journalPostUrl(slug);
  const authorName = post.author?.name || "Citius Holidays";

  return {
    alternates: { canonical: url },
    authors: [{ name: authorName }],
    description,
    keywords: post.categories?.map((category) => category.title).join(", "),
    openGraph: {
      authors: [authorName],
      description,
      images: imageUrl
        ? [
            {
              alt: getImageAlt(post.mainImage, post.title),
              height: 630,
              url: imageUrl,
              width: 1200,
            },
          ]
        : [],
      locale: "en_US",
      modifiedTime: post._updatedAt,
      publishedTime: post.publishedAt || post._createdAt,
      siteName: "Citius Holidays",
      tags: post.categories?.map((category) => category.title),
      title: post.title,
      type: "article",
      url,
    },
    title: { absolute: `${post.title} | ${JOURNAL_NAME}` },
    twitter: {
      card: "summary_large_image",
      description,
      images: imageUrl ? [imageUrl] : [],
      title: post.title,
    },
  };
}

export default function PostPage({ params }) {
  return (
    <Suspense fallback={<JournalStoryLoadingShell />}>
      <PostContent params={params} />
    </Suspense>
  );
}

/** One column width shared by the header, cover, body rail and story list, so every edge lines up. */
const STORY_FRAME = "mx-auto max-w-[66rem] px-4 sm:px-6 lg:px-8";
const BACK_LINK =
  "-ml-2 inline-flex min-h-11 items-center gap-2 rounded-full px-2 font-semibold text-public-blue transition-colors duration-200 hover:text-public-ink focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2";
const RAIL_LINK = `${BACK_LINK} text-sm`;
/** How far the cover hangs below the blue band onto the page. */
const COVER_OVERLAP_BOTTOM = "bottom-24 sm:bottom-32 lg:bottom-44";

/**
 * Mirrors the story header (blue band, breadcrumb, title, standfirst, byline) and the body column
 * so the loaded header lands where the placeholder was.
 */
function JournalStoryLoadingShell() {
  return (
    <section
      aria-label="Loading story"
      className="min-h-screen animate-pulse bg-public-paper motion-reduce:animate-none"
      role="status"
    >
      <div className={`${PUBLIC_APP_BLUE} pt-32 pb-16 lg:pt-40 lg:pb-20`}>
        <div className={STORY_FRAME}>
          <div className="h-11 w-32 rounded bg-white/10" />
          <div className="mt-8 h-[2.75rem] max-w-[18ch] rounded-lg bg-white/10 sm:h-[4rem] lg:h-[5.25rem]" />
          <div className="mt-6 h-[3.75rem] max-w-[52ch] rounded-lg bg-white/10 sm:h-[4.125rem]" />
          <div className="mt-10 h-11 w-64 rounded bg-white/10" />
        </div>
      </div>
      <div className={`${STORY_FRAME} py-14 lg:py-20`}>
        <div className="space-y-5 lg:ml-[16rem] lg:max-w-[40rem]">
          <div className="h-4 w-full rounded bg-public-blue/10" />
          <div className="h-4 w-full rounded bg-public-blue/10" />
          <div className="h-4 w-5/6 rounded bg-public-blue/10" />
        </div>
      </div>
    </section>
  );
}

const BIO_COMPONENTS = {
  block: {
    normal: ({ children }) => <p className="mt-3 first:mt-0">{children}</p>,
  },
};

function StoryContentsList({ contents }) {
  return (
    <ol className="mt-3 space-y-1 border-public-ink/10 border-l">
      {contents.map((entry) => (
        <li key={entry.id}>
          <a
            className="-ml-px block border-transparent border-l py-1.5 pl-4 text-public-muted text-sm leading-snug transition-colors duration-200 hover:border-public-orange-ink hover:text-public-ink focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2"
            href={`#${entry.id}`}
          >
            {entry.title}
          </a>
        </li>
      ))}
    </ol>
  );
}

/** Desktop-only side rail: the story's sections, its subjects, and the way back. */
function StoryRail({ categories, contents }) {
  return (
    <aside aria-label="About this story" className="hidden lg:block">
      <div className="sticky top-28 space-y-10">
        {contents.length > 0 ? (
          <nav aria-labelledby="journal-contents-rail-title">
            <h2 className="font-semibold text-public-ink text-sm" id="journal-contents-rail-title">
              In this story
            </h2>
            <StoryContentsList contents={contents} />
          </nav>
        ) : null}
        {categories.length > 0 ? (
          <div>
            <h2 className="font-semibold text-public-ink text-sm">Filed under</h2>
            <p className="mt-2 text-public-muted text-sm leading-relaxed">
              {categories.join(", ")}
            </p>
          </div>
        ) : null}
        <Link className={RAIL_LINK} href="/blog">
          <ArrowLeft aria-hidden="true" className="size-4" />
          All stories
        </Link>
      </div>
    </aside>
  );
}

/** Small screens get the same contents as a native disclosure above the story. */
function StoryContentsDisclosure({ contents }) {
  if (contents.length === 0) {
    return null;
  }
  return (
    <details className="group mb-10 border-public-ink/10 border-y py-2 lg:hidden">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 font-semibold text-public-ink text-sm [&::-webkit-details-marker]:hidden">
        In this story
        <ChevronDown
          aria-hidden="true"
          className="size-4 text-public-muted transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <nav aria-label="In this story" className="pb-3">
        <StoryContentsList contents={contents} />
      </nav>
    </details>
  );
}

function RelatedTrail({ slug }) {
  if (!isTrailSlug(slug)) {
    return null;
  }
  const trail = getTrailBySlug(slug);
  if (!(trail && ["comingSoon", "published"].includes(trail.status))) {
    return null;
  }
  return (
    <aside
      aria-labelledby="journal-trail-title"
      className="mt-14 rounded-[var(--radius-public-media)] bg-[#102a83] p-6 text-white sm:p-8"
    >
      <h2 className="font-semibold text-sm text-white/75" id="journal-trail-title">
        The route in this story
      </h2>
      <Link
        className="group mt-3 inline-flex items-center gap-3 font-heading font-semibold text-2xl text-white tracking-[-0.02em] transition-colors duration-200 hover:text-public-orange focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-4 sm:text-[1.75rem]"
        href={`/pilgrimage/${trail.slug}`}
      >
        {trail.title}
        <ArrowRight
          aria-hidden="true"
          className="size-5 shrink-0 transition-transform duration-200 fine-hover:group-hover:translate-x-1 motion-reduce:transition-none"
        />
      </Link>
      {trail.subtitle ? (
        <p className="mt-2 text-base text-white/80 leading-relaxed">{trail.subtitle}</p>
      ) : null}
    </aside>
  );
}

function AuthorNote({ author }) {
  if (!(author?.name && Array.isArray(author.bio) && author.bio.length > 0)) {
    return null;
  }
  return (
    <aside
      aria-labelledby="journal-author-title"
      className="mt-14 border-public-ink/10 border-t pt-8"
    >
      <h2 className="sr-only" id="journal-author-title">
        About {author.name}
      </h2>
      <JournalByline author={author} />
      <div className="mt-4 text-base text-public-ink/85 leading-relaxed">
        <PortableText components={BIO_COMPONENTS} value={author.bio} />
      </div>
    </aside>
  );
}

/** The next stories, as a strip on the Citius-blue band between the story and the planning call. */
function MoreFromJournal({ posts }) {
  if (!posts?.length) {
    return null;
  }
  return (
    <section
      aria-labelledby="journal-more-title"
      className={`relative isolate overflow-hidden ${PUBLIC_APP_BLUE} py-20 text-white lg:py-26`}
    >
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10 opacity-60`} />
      <div className={PUBLIC_FRAME}>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2
            className="text-balance font-heading font-semibold text-[clamp(min(2rem,12.6vw),3.8vw,3.35rem)] text-white leading-[1.04] tracking-[-0.035em]"
            id="journal-more-title"
          >
            More stories
          </h2>
          <Link
            className="-mr-2 inline-flex min-h-11 items-center gap-2 rounded-full px-2 font-semibold text-sm text-white transition-colors duration-200 hover:text-citius-orange focus-visible:outline-2 focus-visible:outline-citius-orange focus-visible:outline-offset-2"
            href="/blog"
          >
            All stories
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
        <ul
          className={`mt-12 grid gap-x-8 gap-y-14 md:grid-cols-2 ${posts.length > 2 ? "lg:grid-cols-3" : ""}`}
        >
          {posts.map((post) => (
            <li key={post._id}>
              <JournalCard post={post} showExcerpt={false} tone="night" />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

async function PostContent({ params }) {
  const { slug } = await params;
  const post = await cachedSanityFetch(POST_QUERY, { slug }, ["blog"]);

  if (!post) {
    notFound();
  }

  const standfirst = cleanText(post.excerpt);
  const updatedAt = getJournalUpdatedDate(post);
  const categories = (post.categories ?? []).flatMap((category) =>
    category?.title ? [category.title] : []
  );
  const hasCover = Boolean(post.mainImage?.asset);
  const structuredImage = getCroppedImageUrl(post.mainImage, 1200, 630);
  const body = withoutRepeatedTitle(post.body, post.title);
  const contents = getStoryContents(body);
  const headingIds = new Map(contents.map((entry) => [entry.key, entry.id]));

  return (
    <article className={`bg-public-paper text-public-ink ${styles.story}`}>
      <div aria-hidden="true" className={styles.progress} />
      <JournalJsonLd data={buildBlogPostingJsonLd(post, { imageUrl: structuredImage })} />
      <JournalJsonLd
        data={buildBreadcrumbJsonLd([
          { name: "Citius Holidays", url: SITE_URL },
          { name: JOURNAL_NAME, url: `${SITE_URL}/blog` },
          { name: post.title, url: journalPostUrl(slug) },
        ])}
      />

      <header className="relative isolate text-white">
        <div
          aria-hidden="true"
          className={`absolute inset-x-0 top-0 -z-20 overflow-hidden ${PUBLIC_APP_BLUE} ${hasCover ? COVER_OVERLAP_BOTTOM : "bottom-0"}`}
        >
          <div className={PUBLIC_DOODLE_LAYER} />
        </div>
        <div
          className={`${STORY_FRAME} pt-32 lg:pt-40 ${hasCover ? "pb-10 lg:pb-14" : "pb-16 lg:pb-20"}`}
        >
          <nav aria-label="Breadcrumb">
            <Link
              className="-ml-2 inline-flex min-h-11 items-center gap-2 rounded-full px-2 font-semibold text-sm text-white/85 transition-colors duration-200 hover:text-white focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2"
              href="/blog"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              {JOURNAL_NAME}
            </Link>
          </nav>
          <h1 className="public-enter mt-8 max-w-[20ch] text-balance font-heading font-semibold text-[clamp(min(2.5rem,13vw),6vw,5.25rem)] text-white leading-[1] tracking-[-0.045em]">
            {post.title}
          </h1>
          {standfirst ? (
            <p className="public-enter mt-6 max-w-[52ch] text-pretty text-lg text-white/80 leading-8 [--public-enter-delay:60ms] sm:text-xl sm:leading-9">
              {standfirst}
            </p>
          ) : null}
          <div className="public-enter mt-10 flex flex-wrap items-center gap-x-10 gap-y-4 border-white/20 border-t pt-6 [--public-enter-delay:100ms]">
            <JournalByline author={post.author} tone="night" />
            <div className="text-white/75">
              <JournalMeta post={post} />
              {updatedAt ? (
                <p className="mt-1 text-sm">
                  Updated <time dateTime={updatedAt}>{formatJournalDate(updatedAt)}</time>
                </p>
              ) : null}
            </div>
          </div>
        </div>
        {hasCover ? (
          <figure className="relative isolate">
            <JournalAmbient className={COVER_OVERLAP_BOTTOM} fade image={post.mainImage} />
            <div className={`${STORY_FRAME} relative flex justify-center pt-6 lg:pt-10`}>
              <JournalPlate
                alt={getImageAlt(post.mainImage, post.title)}
                className={`rounded-[0.4rem] shadow-[0_4px_8px_rgb(6_16_48/0.3),0_48px_80px_-36px_rgb(6_16_48/0.85)] ${styles.reveal}`}
                image={post.mainImage}
                maxHeightClass="[--plate-max-h:68svh]"
                priority
                sizes="(max-width: 1023px) 92vw, 900px"
                width={1600}
              />
            </div>
          </figure>
        ) : null}
      </header>

      <div className={`${STORY_FRAME} py-14 lg:py-20`}>
        <div className="lg:grid lg:grid-cols-[12rem_minmax(0,40rem)] lg:gap-x-16">
          <StoryRail categories={categories} contents={contents} />
          <div className={`min-w-0 ${styles.storyBody}`}>
            <StoryContentsDisclosure contents={contents} />
            {body.length > 0 ? (
              <JournalPortableText headingIds={headingIds} postTitle={post.title} value={body} />
            ) : (
              <p className="text-lg text-public-ink">This story has no text yet.</p>
            )}

            {categories.length > 0 ? (
              <p className="mt-12 text-public-muted text-sm lg:hidden">
                Filed under {categories.join(", ")}
              </p>
            ) : null}

            <RelatedTrail slug={post.relatedTrail} />
            <AuthorNote author={post.author} />

            <p className="mt-14">
              <Link className={BACK_LINK} href="/blog">
                <ArrowLeft aria-hidden="true" className="size-4" />
                All stories in the {JOURNAL_NAME}
              </Link>
            </p>
          </div>
        </div>
      </div>

      <MoreFromJournal posts={post.more} />
      <PublicPlanningCta
        body="Pilgrimages, group tours, and company events, planned from our offices in Mumbai, Bengaluru, and Kolkata. Tell us who is travelling and when."
        cta="Talk to the team"
        title="Planning a journey like this?"
      />
    </article>
  );
}
