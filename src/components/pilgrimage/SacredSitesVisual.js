import Image from "next/image";
import { PUBLIC_APP_BLUE, PUBLIC_DOODLE_LAYER, PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { cn } from "@/lib/utils";
import { sacredSites, yatraProfile } from "../../data/trails";

const PEAK_METRES = 6638;
const GROUND_METRES = 1400;
const METRES = new Intl.NumberFormat("en-IN");

/** After the pass the ground falls away to the right, so names move up into the sky. */
const PASS = yatraProfile.findIndex((stop) => stop.siteId === "drolmala");

/** Distance below the summit of Mount Kailash, in percent of the drawing. One scale for all of it. */
const depth = (metres) => ((PEAK_METRES - metres) / (PEAK_METRES - GROUND_METRES)) * 100;

// Heights are to scale. Sideways the places only stand in order: the site states no distances for
// most legs, so the spacing is set to keep the names apart, once for phones and once for wide screens.
const PHONE_X = [1, 5, 9, 13, 26, 37, 47, 61, 76, 82, 87, 91, 95, 99];
const WIDE_X = [4, 9, 14.5, 21, 29, 37, 44, 52, 62, 68, 75, 81, 87, 96];

const routePoints = (xs) =>
  ["0,100", ...yatraProfile.map((stop, i) => `${xs[i]},${depth(stop.metres)}`), "100,100"].join(
    " "
  );

/** The page's own blue taken most of the way to its night: the ground the route crosses. */
const GROUND = "[--ground:color-mix(in_srgb,var(--color-public-night)_55%,#102a83)]";

/**
 * How far down each stop's name hangs under the line, in percent of the drawing. On phones the names
 * step down from right to left, and the pass, with no room below it, carries its name above.
 *
 * The container widths below are in rem, so they shrink as a reader enlarges the text: a wide screen
 * then takes the phone's steps, and where even those would run together the names leave the drawing
 * for a list under it (NAMES_IN_DRAWING, NAMES_UNDER_DRAWING).
 */
const LABELS = {
  drolmala: {
    className:
      "-right-[22cqi] bottom-2 sm:max-lg:@min-[30rem]:-right-28 text-right lg:right-2 lg:bottom-0 lg:@max-[60rem]:right-auto lg:@max-[60rem]:bottom-2 lg:@max-[60rem]:left-2 lg:@max-[60rem]:text-left",
    phone: 0,
    wide: 61,
  },
  gaurikunda: {
    className:
      "right-2 bottom-0 text-right lg:@min-[60rem]:right-auto lg:@min-[60rem]:left-2 lg:@min-[60rem]:text-left",
    phone: 46,
    wide: 52,
  },
  mansarovar: { className: "bottom-0 left-2", phone: 74, wide: 52 },
  yamadwar: { className: "bottom-0 left-2", phone: 60, wide: 52 },
};

const NAMES_IN_DRAWING = "@max-[16rem]:hidden lg:@max-[42rem]:hidden";
const NAMES_UNDER_DRAWING = "hidden @max-[16rem]:flex lg:@max-[42rem]:flex";

const isNamed = (stop) => Boolean(stop.siteId) || stop.metres === GROUND_METRES;
const heightOf = (stop) => `${METRES.format(stop.metres)}m`;

const KAILASH = sacredSites.find((site) => site.id === "kailash");
const STOPS = sacredSites.filter((site) => site.id !== "kailash");

/** The way through the ground, and each photograph in a shape that suits it. */
const STOP_LAYOUT = {
  drolmala: {
    article: "md:col-span-6 lg:col-span-5",
    photo: "aspect-[2.35/1] lg:aspect-[2.29/1]",
    picture: "object-top",
    sizes: "(max-width: 767px) 100vw, 540px",
  },
  gaurikunda: {
    article: "md:col-span-6 lg:col-span-4",
    photo: "aspect-[16/9] sm:aspect-[3/1] md:aspect-[2.35/1] lg:aspect-[1.815/1]",
    picture: "object-[40%_50%]",
    sizes: "(max-width: 639px) 215vw, 980px",
  },
  mansarovar: {
    article: "md:col-span-12 lg:grid lg:grid-cols-12 lg:items-center lg:gap-x-6",
    photo: "aspect-[1.61/1] md:aspect-[2/1] lg:col-span-8 lg:aspect-[2.12/1]",
    picture: "md:object-[50%_70%]",
    sizes: "(max-width: 1023px) 100vw, 880px",
    text: "lg:col-span-4 lg:mt-0",
  },
  pashupatinath: {
    article:
      "md:max-lg:@min-[30rem]:grid lg:@min-[60rem]:grid md:grid-cols-12 md:items-center md:gap-x-6 md:col-span-12 lg:col-span-8 lg:col-start-3 lg:@min-[60rem]:-mt-[min(15.4cqi,13.6rem)] lg:grid-cols-8",
    photo:
      "aspect-[4/5] sm:aspect-[3/2] md:col-span-7 md:aspect-[4/3] lg:col-span-4 lg:aspect-[4/3] xl:col-span-5 xl:aspect-[1.64/1]",
    picture: "md:object-[50%_58%]",
    sizes: "(max-width: 767px) 100vw, 540px",
    text: "md:col-span-5 md:max-lg:@min-[30rem]:mt-0 lg:@min-[60rem]:mt-0 lg:col-span-4 xl:col-span-3",
  },
  yamadwar: {
    article:
      "md:max-lg:@min-[30rem]:grid md:grid-cols-12 md:items-center md:gap-x-6 md:col-span-12 lg:col-span-3 lg:block",
    photo: "aspect-[4/5] sm:aspect-[3/2] md:col-span-7 md:aspect-[4/3] lg:aspect-[1.33/1]",
    picture: "object-[50%_45%]",
    sizes: "(max-width: 767px) 100vw, 410px",
    text: "md:col-span-5 md:max-lg:@min-[30rem]:mt-0 lg:mt-6",
  },
};

function SiteWords({ className, site }) {
  return (
    <div className={cn("wrap-anywhere min-w-0", className)}>
      <div>
        <h3
          className="text-balance font-heading font-semibold text-2xl tracking-[-0.025em] lg:text-[1.75rem]"
          id={`sacred-site-${site.id}`}
        >
          {site.name}
        </h3>
        <p className="mt-1.5 font-medium text-base text-citius-orange tabular-nums">
          {site.location} • {site.elevation}
        </p>
      </div>
      <p className="mt-4 max-w-[60ch] text-pretty font-medium text-base leading-7">
        {site.significance}
      </p>
      <p className="mt-3 max-w-[66ch] text-pretty text-sm text-white/75 leading-6">
        {site.description}
      </p>
    </div>
  );
}

/** The climb out of Kathmandu, over the pass and back down, in front of the peak it goes around. */
function YatraProfile() {
  return (
    <div className="relative mx-auto aspect-[390/367] w-full max-w-[40rem] lg:aspect-[1408/634] lg:max-w-[88rem]">
      {/* Its top edge is the summit, so it stands at its own height above the line. Its right foot
          ends behind the pass. */}
      <Image
        alt={KAILASH.image.alt}
        className="absolute top-0 right-[24%] h-auto w-[93%] max-w-none [clip-path:polygon(43%_0,100%_0,100%_100%,32%_100%,32%_78%,38%_52%,42.5%_36%)] lg:right-[38%] lg:w-[44.2%] lg:[clip-path:none]"
        height={757}
        sizes="(max-width: 640px) 93vw, 622px"
        src="/gallery/spiritual/kailash-peak.webp"
        width={1481}
      />
      {[
        { className: "lg:hidden", xs: PHONE_X },
        { className: "hidden lg:block", xs: WIDE_X },
      ].map(({ className, xs }) => (
        <svg
          aria-hidden="true"
          className={cn("absolute inset-0 size-full overflow-visible", className)}
          key={className}
          preserveAspectRatio="none"
          viewBox="0 0 100 100"
        >
          <polygon className="fill-(--ground)" points={`0,101 ${routePoints(xs)} 100,101`} />
          <polyline
            className="fill-none stroke-[3] stroke-citius-orange"
            points={`-100,100 ${routePoints(xs)} 200,100`}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      ))}
      <ol aria-label="Heights along the route" className={cn("absolute inset-0", NAMES_IN_DRAWING)}>
        {yatraProfile.map((stop, i) => {
          const label = LABELS[stop.siteId];
          const y = depth(stop.metres);
          const isGround = stop.metres === GROUND_METRES;
          const height = heightOf(stop);
          return (
            <li
              className={cn(
                "absolute top-(--y) left-(--x) lg:left-(--wide-x)",
                label && "h-(--drop) border-white/35 border-l lg:@min-[60rem]:h-(--wide-drop)"
              )}
              key={PHONE_X[i]}
              style={{
                "--drop": label && `${Math.max(label.phone - y, 0)}%`,
                "--wide-drop": label && `${label.wide - y}%`,
                "--wide-x": `${WIDE_X[i]}%`,
                "--x": `${PHONE_X[i]}%`,
                "--y": `${y}%`,
              }}
            >
              {label ? (
                <span
                  className={cn(
                    "absolute whitespace-nowrap font-medium text-[0.8125rem] leading-tight sm:text-base",
                    label.className
                  )}
                >
                  {stop.place}
                  <span className="block text-white/75 tabular-nums">{height}</span>
                </span>
              ) : (
                <span
                  className={cn(
                    "absolute top-3 whitespace-nowrap leading-tight",
                    isGround
                      ? "left-3 font-medium text-[0.8125rem] sm:text-base lg:left-0"
                      : "sr-only text-white/75 text-xs xl:@min-[60rem]:not-sr-only xl:@min-[60rem]:absolute xl:@min-[60rem]:left-2",
                    !isGround &&
                      (i > PASS
                        ? "xl:@min-[60rem]:top-auto xl:@min-[60rem]:bottom-1"
                        : "xl:@min-[60rem]:top-2"),
                    isGround && i > 0 && "right-2 left-auto text-right lg:right-0 lg:left-auto"
                  )}
                >
                  {stop.place} <span className="block text-white/75 tabular-nums">{height}</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {yatraProfile.map((stop, i) => (
        <span
          aria-hidden="true"
          className={cn(
            "absolute top-(--y) left-(--x) -translate-x-1/2 -translate-y-1/2 rounded-full bg-citius-orange lg:left-(--wide-x)",
            stop.siteId ? "size-3 ring-(--ground) ring-3" : "hidden size-1.5 lg:block",
            // Centred on the stem, which starts a pixel in.
            LABELS[stop.siteId] && "ml-px"
          )}
          key={PHONE_X[i]}
          style={{
            "--wide-x": `${WIDE_X[i]}%`,
            "--x": `${PHONE_X[i]}%`,
            "--y": `${depth(stop.metres)}%`,
          }}
        />
      ))}
    </div>
  );
}

/** The same names in the same order under the drawing, for text too large to stand inside it. */
function YatraNames() {
  return (
    <div className={cn("bg-(--ground)", NAMES_UNDER_DRAWING)}>
      <ol
        aria-label="Heights along the route"
        className={`${PUBLIC_FRAME} flex flex-wrap gap-x-6 gap-y-3 pt-8`}
      >
        {yatraProfile.map((stop, i) => (
          <li
            className={cn(
              "font-medium text-[0.8125rem] leading-tight sm:text-base",
              !isNamed(stop) && "sr-only"
            )}
            key={PHONE_X[i]}
          >
            {stop.place} <span className="block text-white/75 tabular-nums">{heightOf(stop)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function RouteStop({ site }) {
  const layout = STOP_LAYOUT[site.id];
  return (
    <li className={layout.article}>
      <div
        className={cn("relative -mx-4 overflow-hidden sm:mx-0 sm:rounded-[1.75rem]", layout.photo)}
      >
        <Image
          alt={site.image.alt}
          className={cn("object-cover", layout.picture)}
          fill
          sizes={layout.sizes}
          src={site.image.src}
        />
      </div>
      <SiteWords className={cn("mt-6", layout.text)} site={site} />
    </li>
  );
}

export default function SacredSitesVisual({ className }) {
  return (
    <section
      aria-labelledby="sacred-sites-title"
      className={cn(
        `@container relative isolate overflow-hidden ${GROUND} ${PUBLIC_APP_BLUE} pt-20 text-white lg:pt-26`,
        className
      )}
    >
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10 opacity-60`} />
      <div
        className={`${PUBLIC_FRAME} grid grid-cols-1 gap-x-6 gap-y-12 md:grid-cols-2 lg:grid-cols-12`}
      >
        <div className="lg:col-span-5">
          <h2
            className="text-balance font-heading font-semibold text-[clamp(min(2rem,12.6vw),3.8vw,3.35rem)] leading-[1.04] tracking-[-0.035em]"
            id="sacred-sites-title"
          >
            Stops along the yatra
          </h2>
          <p className="mt-5 max-w-[38ch] text-pretty text-base text-white/75 leading-7">
            The main stops on the Kailash Mansarovar route, and why each one matters.
          </p>
        </div>
        <SiteWords className="lg:col-span-4 lg:col-start-9" site={KAILASH} />
      </div>

      <div className="relative isolate mt-10 lg:@min-[60rem]:-mt-[min(6cqi,5.3rem)]">
        <YatraProfile />
        <YatraNames />

        <div className="relative pt-28 pb-20 lg:@min-[60rem]:pt-0">
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-(--ground)">
            <div className={`${PUBLIC_DOODLE_LAYER} opacity-35`} />
          </div>
          <div className="absolute inset-x-0 top-0 mx-auto max-w-[40rem] lg:max-w-[88rem]">
            <p className="absolute top-15 left-4 text-pretty text-white/75 text-xs leading-4 sm:top-18 lg:@min-[60rem]:right-[4%] lg:@min-[60rem]:left-auto lg:@min-[60rem]:w-40 lg:@min-[60rem]:text-right">
              Heights are to scale. The line shows the order of the days, not distance.
            </p>
          </div>
          <ol
            className={`${PUBLIC_FRAME} grid grid-cols-1 gap-y-16 md:grid-cols-12 md:gap-x-6 lg:gap-y-15`}
          >
            {STOPS.map((site) => (
              <RouteStop key={site.id} site={site} />
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
