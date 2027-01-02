import { PortableText } from "@portabletext/react";
import Image from "next/image";
import { safePublicHref } from "@/lib/publicHref";
import { JOURNAL_PLATE_FIT_CLASS, journalPlateFitStyle } from "./JournalPlate";
import styles from "./journal.module.css";
import {
  cleanText,
  getImageAlt,
  getLeadParagraph,
  getPlateImage,
  withoutRepeatedTitle,
} from "./journalContent";

const HEADING_BASE = "scroll-mt-28 text-balance font-heading text-public-night first:mt-0";
const SECTION_HEADING = `${HEADING_BASE} mt-14 mb-4 font-semibold text-[1.625rem] leading-[1.15] tracking-[-0.025em] md:text-[1.875rem]`;

function createComponents(postTitle, headingIds, lead) {
  const sectionId = (value) => (value?._key ? headingIds.get(value._key) : undefined);
  return {
    block: {
      // A pull-quote: set large in Poppins under an orange quotation mark, reaching past the measure.
      blockquote: ({ children }) => (
        <blockquote className="relative my-14 border-public-ink/10 border-y py-8 font-heading font-medium text-[clamp(min(1.375rem,11vw),2.4vw,1.75rem)] text-public-night leading-[1.35] tracking-[-0.02em] lg:mr-[-6rem]">
          <span
            aria-hidden="true"
            className="-mb-3 block font-heading font-semibold text-[4.5rem] text-citius-orange leading-[0.8]"
          >
            &ldquo;
          </span>
          {children}
        </blockquote>
      ),
      // Editors sometimes use H1 inside the body; the page title is the only h1.
      h1: ({ children, value }) => (
        <h2 className={SECTION_HEADING} id={sectionId(value)}>
          {children}
        </h2>
      ),
      h2: ({ children, value }) => (
        <h2 className={SECTION_HEADING} id={sectionId(value)}>
          {children}
        </h2>
      ),
      h3: ({ children }) => (
        <h3
          className={`${HEADING_BASE} mt-10 mb-3 font-semibold text-[1.3125rem] leading-snug tracking-[-0.015em]`}
        >
          {children}
        </h3>
      ),
      h4: ({ children }) => (
        <h4 className="mt-8 mb-2 font-heading font-semibold text-lg text-public-night leading-snug">
          {children}
        </h4>
      ),
      normal: ({ children, value }) => {
        if (lead && value?._key === lead.key) {
          return (
            <p
              className={`mt-6 text-pretty text-public-ink text-xl leading-[1.65] first:mt-0 sm:text-[1.375rem] ${lead.dropCap ? styles.dropCap : ""}`}
            >
              {children}
            </p>
          );
        }
        return <p className="mt-6 text-pretty first:mt-0">{children}</p>;
      },
    },
    list: {
      bullet: ({ children }) => (
        <ul className="mt-6 list-disc space-y-2 pl-6 marker:text-public-orange-ink">{children}</ul>
      ),
      number: ({ children }) => (
        <ol className="mt-6 list-decimal space-y-2 pl-6 marker:text-public-muted">{children}</ol>
      ),
    },
    listItem: {
      bullet: ({ children }) => <li className="pl-1">{children}</li>,
      number: ({ children }) => <li className="pl-1">{children}</li>,
    },
    marks: {
      em: ({ children }) => <em>{children}</em>,
      link: ({ children, value }) => {
        const href = safePublicHref(value?.href);
        if (!href) {
          return <span>{children}</span>;
        }
        return (
          <a
            className="text-public-blue underline decoration-[0.07em] underline-offset-[0.18em] transition-colors duration-200 hover:text-public-orange-ink focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2"
            href={href}
            rel={value?.blank ? "noopener noreferrer" : undefined}
            target={value?.blank ? "_blank" : undefined}
          >
            {children}
          </a>
        );
      },
      strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
    },
    types: {
      image: ({ value }) => {
        const plate = getPlateImage(value, 1400);
        if (!plate) {
          return null;
        }
        const caption = cleanText(value?.caption);
        return (
          <figure className="my-14">
            <Image
              alt={getImageAlt(value, postTitle)}
              className={`public-media-edge mx-auto object-contain [--plate-max-h:80svh] ${JOURNAL_PLATE_FIT_CLASS} ${styles.reveal}`}
              height={plate.height}
              sizes="(max-width: 767px) 100vw, 720px"
              src={plate.src}
              style={journalPlateFitStyle(plate)}
              width={plate.width}
            />
            {caption ? (
              <figcaption className="mt-3 font-sans text-public-muted text-sm leading-relaxed">
                {caption}
              </figcaption>
            ) : null}
          </figure>
        );
      },
    },
  };
}

const NO_HEADING_IDS = new Map();

/**
 * The story body, set for long reading in Inter: 17–18px, 1.75 leading, about 68 characters a line.
 * The first paragraph is set a step larger as the story's lead and opens on a Poppins drop cap. `headingIds` maps a section
 * heading's block key to the anchor id the contents list links to.
 */
export default function JournalPortableText({ headingIds = NO_HEADING_IDS, postTitle, value }) {
  const blocks = withoutRepeatedTitle(value, postTitle);
  return (
    <div className="max-w-[68ch] text-[1.0625rem] text-public-ink/90 leading-[1.75] sm:text-lg">
      <PortableText
        components={createComponents(postTitle, headingIds, getLeadParagraph(blocks))}
        value={blocks}
      />
    </div>
  );
}
