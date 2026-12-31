import Image from "next/image";

/**
 * A dark card under a banner image, as on the Contact office cards. A hero card may carry an
 * orange badge on the seam; cards further down a page go without, since the photograph already
 * says what the badge would. Pages pass the heading, the body, and a row of actions; `as` sets the outer element so a
 * list of cards stays a list.
 */
export default function PublicBannerCard({
  actions = null,
  as: Element = "li",
  banner,
  children,
  icon: Icon = null,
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
      <div
        className={`relative flex flex-1 flex-col px-6 pb-6 sm:px-7 sm:pb-7 ${Icon ? "pt-9" : "pt-6"}`}
      >
        {Icon ? (
          <span
            aria-hidden="true"
            className="absolute -top-7 left-6 grid size-14 place-items-center rounded-full bg-public-night ring-4 ring-public-night sm:left-7"
          >
            <span className="grid size-full place-items-center rounded-full bg-citius-orange">
              <Icon className="size-6 text-public-night" strokeWidth={2} />
            </span>
          </span>
        ) : null}
        {title}
        {children}
        {actions ? <div className="mt-6 grid grid-cols-2 gap-2">{actions}</div> : null}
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
