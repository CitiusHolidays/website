import Link from "next/link";
import JournalAmbient from "./JournalCover";
import JournalMeta from "./JournalMeta";
import JournalPlate from "./JournalPlate";
import styles from "./journal.module.css";
import { getExcerpt, JOURNAL_NAME } from "./journalContent";

const TONES = {
  night: {
    author: "text-white/70",
    excerpt: "text-white/75",
    link: "text-white fine-hover:group-hover:text-citius-orange focus-visible:after:outline-citius-orange",
    meta: "text-white/70",
    well: "ring-1 ring-white/15",
  },
  paper: {
    author: "text-public-muted",
    excerpt: "text-public-ink/75",
    link: "text-public-night fine-hover:group-hover:text-public-blue focus-visible:after:outline-public-orange-ink",
    meta: "text-public-muted",
    well: "",
  },
};

/**
 * One story in a contents list. Its cover sits whole in a Citius-blue well lit by its own duotone
 * wash (many covers carry their headline in the artwork, so they are never cropped), and the
 * words follow below on the page ground. The title link covers the whole card.
 */
export default function JournalCard({ post, showExcerpt = true, tone = "paper" }) {
  const excerpt = showExcerpt ? getExcerpt(post, 140) : null;
  const palette = TONES[tone] ?? TONES.paper;
  const hasCover = Boolean(post.mainImage?.asset);

  return (
    <article className="group relative flex h-full flex-col">
      <div
        className={`relative isolate flex aspect-[4/3] items-center justify-center overflow-hidden rounded-[var(--radius-public-media)] bg-[#102a83] p-6 [container-type:size] sm:p-8 ${palette.well}`}
      >
        {hasCover ? (
          <>
            <JournalAmbient image={post.mainImage} />
            <div className={`flex size-full items-center justify-center ${styles.rise}`}>
              <JournalPlate
                alt=""
                className="rounded-[0.3rem] shadow-[0_2px_4px_rgb(6_16_48/0.3),0_22px_40px_-18px_rgb(6_16_48/0.75)] transition-transform duration-300 ease-out fine-hover:group-hover:-translate-y-1.5 motion-reduce:transition-none"
                image={post.mainImage}
                maxHeightClass="[--plate-max-h:100cqh]"
                sizes="(max-width: 767px) 90vw, (max-width: 1279px) 42vw, 360px"
                width={900}
              />
            </div>
          </>
        ) : (
          <span aria-hidden="true" className="font-heading font-semibold text-2xl text-white/55">
            {JOURNAL_NAME}
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col pt-5">
        <h3 className="text-balance font-heading font-semibold text-[1.3125rem] leading-snug tracking-[-0.015em]">
          <Link
            className={`transition-colors duration-200 after:absolute after:inset-0 after:rounded-[var(--radius-public-media)] after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-4 ${palette.link}`}
            href={`/blog/${post.slug.current}`}
          >
            {post.title}
          </Link>
        </h3>
        {excerpt ? (
          <p className={`mt-2 line-clamp-3 text-pretty text-sm leading-6 ${palette.excerpt}`}>
            {excerpt}
          </p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-4 text-sm">
          <JournalMeta className={palette.meta} post={post} />
          {post.author?.name ? (
            <span className={`inline-flex items-center gap-3 ${palette.author}`}>
              <span aria-hidden="true" className="size-1 rounded-full bg-current opacity-60" />
              {post.author.name}
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
}
