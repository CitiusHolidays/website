import Image from "next/image";
import { PUBLIC_APP_BLUE, PUBLIC_FRAME } from "./publicFrame";

/**
 * A full-width picture under a centred headline on Citius blue: a wavy-line engraving (Contact,
 * Gallery, the Yatra pages) or a flat illustration (the Spiritual Trails hub). The picture's sky
 * deepens to solid blue at the top, so the nav and the headline sit on blue and the picture rises
 * out of it. `children` render after the picture inside the same section; pages use
 * that slot for the cards that overlap the engraving's lower edge.
 *
 * `image.aspect` is the file's width/height ("2400/1815"), so wide screens show the whole picture.
 * Phones get a fixed height and `image.mobilePosition` picks the part worth keeping.
 *
 * `fade` keeps the blue gradient over the picture's top edge; art whose top row is already the page
 * blue turns it off so nothing hides the subject.
 *
 * `scene` is an optional decorative layer drawn over the picture (the Spiritual Trails hub puts its
 * WebGL Kailash there); the picture stays underneath as the first paint and the fallback.
 */
export default function PublicEngravedHero({
  actions = null,
  body = null,
  children = null,
  fade = true,
  image,
  overlap = "-mt-[18vw] sm:-mt-[14vw]",
  scene = null,
  title,
  titleId,
}) {
  return (
    <section
      aria-labelledby={titleId}
      className={`relative isolate flex flex-col overflow-hidden ${PUBLIC_APP_BLUE} text-white`}
    >
      <div className={`${PUBLIC_FRAME} relative z-10 pt-32 text-center sm:pt-36`}>
        <h1
          className="public-enter mx-auto max-w-[18ch] text-balance font-heading font-medium text-[clamp(min(2.4rem,13.6vw),5vw,4.25rem)] leading-[1.04] tracking-[-0.035em]"
          id={titleId}
        >
          {title}
        </h1>
        {body ? (
          <p className="public-enter mx-auto mt-5 max-w-[44ch] text-pretty text-base text-white/75 leading-7 [--public-enter-delay:80ms] sm:text-lg sm:leading-8">
            {body}
          </p>
        ) : null}
        {actions ? (
          <div className="public-enter mt-8 flex flex-wrap items-center justify-center gap-3 [--public-enter-delay:140ms]">
            {actions}
          </div>
        ) : null}
      </div>

      <div
        className={`relative h-[34rem] sm:aspect-(--engraving-aspect) sm:h-auto ${overlap}`}
        style={{ "--engraving-aspect": image.aspect }}
      >
        <Image
          alt={image.alt ?? ""}
          className={`object-cover ${image.mobilePosition ?? "object-bottom"} sm:object-bottom`}
          fill
          priority
          sizes="100vw"
          src={image.src}
        />
        {scene}
        {fade ? (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[32%] bg-[linear-gradient(to_bottom,#102a83_0%,#102a83_35%,transparent_100%)]"
          />
        ) : null}
      </div>

      {children}
    </section>
  );
}

/** The secondary hero button: white with Citius-blue text, beside the orange primary. */
export const ENGRAVED_HERO_SECONDARY =
  "inline-flex min-h-11 items-center rounded-full border border-white bg-white px-5 font-semibold text-citius-blue text-sm transition-colors duration-200 fine-hover:hover:bg-public-paper focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-3";

/** The primary hero button classes for PublicContactCta (Citius orange). */
export const ENGRAVED_HERO_PRIMARY =
  "border-citius-orange bg-citius-orange text-public-night fine-hover:hover:border-[#ffa53d] fine-hover:hover:bg-[#ffa53d]";
