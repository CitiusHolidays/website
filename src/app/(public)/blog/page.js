import { ArrowRight } from "lucide-react";
import Link from "next/link";
import JournalByline from "@/components/blog/JournalByline";
import JournalCard from "@/components/blog/JournalCard";
import JournalAmbient from "@/components/blog/JournalCover";
import JournalMeta from "@/components/blog/JournalMeta";
import JournalPlate from "@/components/blog/JournalPlate";
import {
  formatJournalDate,
  getExcerpt,
  getImageAlt,
  getJournalDate,
  groupPostsByYear,
  JOURNAL_NAME,
  splitJournalIndex,
} from "@/components/blog/journalContent";
import PublicPlanningCta from "@/components/ui/PublicPlanningCta";
import {
  PUBLIC_APP_BLUE,
  PUBLIC_DOODLE_LAYER,
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import { socialMetadata } from "@/data/socialCards";
import { cachedSanityFetch } from "@/sanity/cachedFetch";

// Every published story: the Journal is small, so the index shows the latest twelve in full and
// lists the rest as an archive instead of paginating.
const POSTS_QUERY = `*[
   _type == "post"
   && defined(slug.current)
]|order(coalesce(publishedAt, _createdAt) desc){
  _id,
  _createdAt,
  title,
  slug,
  publishedAt,
  excerpt,
  mainImage,
  "wordCount": length(string::split(pt::text(body), " ")),
  "body": body[_type == "block"][0...4]{_type, style, children[]{text}},
  author->{name, role, office, image}
}`;

const JOURNAL_INTRO =
  "Field notes from the directors and planners of Citius Holidays: pilgrimage routes, group journeys, and the conferences and incentives we run for companies.";

export const metadata = {
  alternates: { canonical: "https://www.citiusholidays.com/blog" },
  description: JOURNAL_INTRO,
  title: JOURNAL_NAME,
  ...socialMetadata("blog", {
    description: JOURNAL_INTRO,
    path: "/blog",
    title: JOURNAL_NAME,
  }),
};

/**
 * The newest story as the issue's cover: its artwork whole, large, on a full-bleed wash of its own
 * light in Citius blue, and the title set beneath it on the blue band. The title link covers both.
 */
function LeadStory({ post }) {
  const excerpt = getExcerpt(post);
  const hasPlate = Boolean(post.mainImage?.asset);
  return (
    <article aria-labelledby="journal-lead-title" className="group relative isolate">
      <div
        className={`${PUBLIC_FRAME} grid gap-10 pt-10 pb-16 md:grid-cols-12 md:items-center md:gap-10 lg:gap-14 lg:pt-14 lg:pb-24`}
      >
        {hasPlate ? (
          <div className="relative isolate flex justify-center md:col-span-6">
            <div aria-hidden="true" className="absolute -inset-12 -z-10 sm:-inset-20">
              <JournalAmbient fade image={post.mainImage} />
            </div>
            <JournalPlate
              alt={getImageAlt(post.mainImage)}
              className="public-enter rounded-[0.4rem] shadow-[0_4px_8px_rgb(6_16_48/0.3),0_48px_80px_-36px_rgb(6_16_48/0.85)] transition-transform duration-500 ease-out [--public-enter-delay:120ms] fine-hover:group-hover:-translate-y-1.5 motion-reduce:transition-none"
              image={post.mainImage}
              maxHeightClass="[--plate-max-h:58svh] md:[--plate-max-h:min(30rem,64svh)]"
              priority
              sizes="(max-width: 767px) 92vw, 46vw"
              width={1400}
            />
          </div>
        ) : null}
        <div className={hasPlate ? "md:col-span-6" : "md:col-span-12"}>
          <h2
            className="text-balance font-heading font-semibold text-[clamp(1.75rem,3vw,2.75rem)] text-white leading-[1.1] tracking-[-0.025em]"
            id="journal-lead-title"
          >
            <Link
              className="transition-colors duration-200 after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-citius-orange focus-visible:after:-outline-offset-4 fine-hover:group-hover:text-[#ffd6a3]"
              href={`/blog/${post.slug.current}`}
            >
              {post.title}
            </Link>
          </h2>
          <div className="mt-6">
            {excerpt ? (
              <p className="max-w-[48ch] text-pretty text-base text-white/80 leading-7 sm:text-lg sm:leading-8">
                {excerpt}
              </p>
            ) : null}
            <JournalMeta className="mt-5 text-white/70" post={post} />
            {/* The button stands at the left: at the right end of the row the chat button would cover it. */}
            <div className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-5">
              <span
                aria-hidden="true"
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-citius-orange px-5 font-semibold text-public-night text-sm transition-colors duration-200 fine-hover:group-hover:bg-[#ffa53d]"
              >
                Read the story
                <ArrowRight className="size-4 transition-transform duration-200 fine-hover:group-hover:translate-x-0.5 motion-reduce:transition-none" />
              </span>
              <JournalByline author={post.author} tone="night" />
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

function Archive({ posts }) {
  return (
    <section
      aria-labelledby="journal-archive-title"
      className="border-public-ink/10 border-t bg-public-surface py-20 text-public-ink lg:py-26"
    >
      <div className={`${PUBLIC_FRAME} grid gap-10 lg:grid-cols-12`}>
        <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-4`} id="journal-archive-title">
          Earlier stories
        </h2>
        <div className="grid gap-12 lg:col-span-8">
          {groupPostsByYear(posts).map((group) => (
            <section aria-labelledby={`journal-archive-${group.year}`} key={group.year}>
              <h3
                className="font-heading font-semibold text-public-orange-ink text-sm tabular-nums"
                id={`journal-archive-${group.year}`}
              >
                {group.year}
              </h3>
              <ul className="mt-3 border-public-ink/12 border-t">
                {group.items.map((post) => {
                  const date = getJournalDate(post);
                  return (
                    <li className="border-public-ink/12 border-b" key={post._id}>
                      <Link
                        className="flex min-h-14 flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3 transition-colors duration-200 hover:text-public-blue focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2"
                        href={`/blog/${post.slug.current}`}
                      >
                        <span className="font-heading font-medium text-base text-public-night">
                          {post.title}
                        </span>
                        {date ? (
                          <time className="text-public-muted text-sm tabular-nums" dateTime={date}>
                            {formatJournalDate(date)}
                          </time>
                        ) : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </section>
  );
}

export default async function JournalIndexPage() {
  const posts = await cachedSanityFetch(POSTS_QUERY, {}, ["blog"]);
  const { archive, contents, lead } = splitJournalIndex(posts);

  return (
    <div className="bg-public-paper text-public-ink">
      <section
        aria-labelledby="journal-title"
        className={`relative isolate overflow-hidden ${PUBLIC_APP_BLUE} text-white`}
      >
        <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-20`} />
        <div className={`${PUBLIC_FRAME} pt-28 text-center sm:pt-36 lg:pt-40`}>
          <h1
            className="public-enter mx-auto max-w-[22ch] text-balance font-heading font-medium text-[clamp(2.1rem,4.2vw,3.6rem)] leading-[1.08] tracking-[-0.03em]"
            id="journal-title"
          >
            {JOURNAL_NAME}
          </h1>
          <p className="public-enter mx-auto mt-5 max-w-[50ch] text-pretty text-base text-white/80 leading-7 [--public-enter-delay:80ms] sm:text-lg sm:leading-8">
            {JOURNAL_INTRO}
          </p>
        </div>

        <div className="mt-4 sm:mt-6">
          {lead ? (
            <LeadStory post={lead} />
          ) : (
            <div className={`${PUBLIC_FRAME} pt-10 pb-20`}>
              <div className="max-w-2xl border-white/20 border-t pt-10">
                <h2 className="font-heading font-semibold text-3xl">
                  The first story is on its way
                </h2>
                <p className="mt-4 text-lg text-white/80 leading-8">
                  Our directors write here when they have something worth sharing from the road.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>

      {contents.length > 0 ? (
        <section
          aria-labelledby="journal-contents-title"
          className="relative isolate overflow-hidden pt-20 pb-20 lg:pt-28 lg:pb-26"
        >
          <div
            aria-hidden="true"
            className={`${PUBLIC_PAPER_TEXTURE} -z-10 opacity-40 [mask-image:linear-gradient(to_bottom,black,transparent_70%)]`}
          />
          <div className={PUBLIC_FRAME}>
            <h2 className={PUBLIC_SECTION_TITLE} id="journal-contents-title">
              More stories
            </h2>
            <ul className="mt-12 grid gap-x-8 gap-y-14 md:grid-cols-2 xl:grid-cols-3">
              {contents.map((post) => (
                <li key={post._id}>
                  <JournalCard post={post} />
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {archive.length > 0 ? <Archive posts={archive} /> : null}

      <PublicPlanningCta
        body="Pilgrimages, group tours, and company events, planned from our offices in Mumbai, Bengaluru, and Kolkata. Tell us who is travelling and when."
        cta="Talk to the team"
        title="Planning a journey like this?"
      />
    </div>
  );
}
