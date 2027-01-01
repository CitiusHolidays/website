import Image from "next/image";

/**
 * A dark card under a banner image, as on the Contact office cards. The picture says what the card
 * is about, so no icon sits on the seam. Pages pass the heading, the body, and a row of actions;
 * `as` sets the outer element so a list of cards stays a list.
 */
export default function PublicBannerCard({
  actions = null,
  as: Element = "li",
  banner,
  children,
  sizes = "(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 420px",
  title,
}) {
  return (
    <Element className="flex flex-col overflow-hidden rounded-[1.75rem] bg-public-night text-white shadow-[0_36px_70px_-34px_rgb(4_12_48/0.7)] ring-1 ring-white/8">
      <div className="relative h-28 overflow-hidden sm:h-32">
        <Image alt="" className="object-cover" fill sizes={sizes} src={banner} />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[linear-gradient(to_bottom,transparent_40%,rgb(12_17_43/0.55))]"
        />
      </div>
      <div className="relative flex flex-1 flex-col px-[min(1.5rem,6.2vw)] pt-6 pb-6 sm:px-7 sm:pb-7">
        {title}
        {children}
        {/* Two across, or one under the other once enlarged text has no room for its words. */}
        {actions ? (
          <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(7rem,50%_-_0.25rem)),1fr))] gap-2">
            {actions}
          </div>
        ) : null}
      </div>
    </Element>
  );
}

/** Card buttons: orange for the main action, Citius blue for the second. */
export const BANNER_CARD_PRIMARY =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-citius-orange px-3 text-center font-semibold text-public-night text-sm transition-colors duration-200 fine-hover:hover:bg-[#ffa53d] focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2";

export const BANNER_CARD_SECONDARY =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-citius-blue px-3 text-center font-semibold text-sm text-white ring-1 ring-white/20 transition-colors duration-200 fine-hover:hover:bg-[#2452a3] focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2";

export const BANNER_CARD_TITLE = "font-heading font-semibold text-2xl tracking-[-0.025em]";
