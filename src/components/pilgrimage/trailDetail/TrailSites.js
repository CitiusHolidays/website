import { MapPin } from "lucide-react";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";

/** The sacred sites on the way, on a night band between the route and the package. */
export default function TrailSites({ highlights }) {
  if (!highlights?.length) {
    return null;
  }
  return (
    <section
      aria-labelledby="trail-sites-title"
      className="bg-public-night py-20 text-white lg:py-28"
    >
      <div className={PUBLIC_FRAME}>
        <h2 className={`${PUBLIC_SECTION_TITLE} text-white`} id="trail-sites-title">
          Sacred sites along the route
        </h2>
        <ol className="mt-12 grid gap-x-12 md:grid-cols-2 lg:grid-cols-3">
          {highlights.map((site) => (
            <li className="border-white/14 border-t py-7" key={site.title}>
              <h3 className="text-balance font-heading font-semibold text-white text-xl leading-snug">
                {site.title}
              </h3>
              {site.significance ? (
                <p className="mt-1.5 font-medium text-base text-citius-orange">
                  {site.significance}
                </p>
              ) : null}
              {site.location ? (
                <p className="mt-3 flex items-center gap-1.5 text-sm text-white/60">
                  <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
                  {site.location}
                </p>
              ) : null}
              <p className="mt-3 text-[0.95rem] text-white/75 leading-relaxed">
                {site.description}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
