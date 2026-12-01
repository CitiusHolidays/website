import { BedDouble, Check, Minus } from "lucide-react";
import PublicBannerCard, { BANNER_CARD_TITLE } from "@/components/ui/PublicBannerCard";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import { TrailFactRows } from "./parts";

function MarkedList({ items, included }) {
  const Icon = included ? Check : Minus;
  return (
    <ul className="mt-4 flex-1 divide-y divide-white/8">
      {items.map((item) => (
        <li
          className="flex items-start gap-3 py-2.5 text-[0.95rem] text-white/80 leading-relaxed"
          key={item}
        >
          <Icon
            aria-hidden="true"
            className={
              included
                ? "mt-1 size-4 shrink-0 text-citius-orange"
                : "mt-1 size-4 shrink-0 text-white/45"
            }
            strokeWidth={2.25}
          />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function supportRows(details) {
  const rows = [];
  if (details.transport) {
    rows.push(
      { label: "Surface", value: details.transport.surface },
      { label: "Flight", value: details.transport.flight },
      { label: "Border", value: details.transport.border }
    );
  }
  if (details.medical) {
    rows.push(
      { label: "Medical support", value: details.medical.support },
      { label: "Health checkup", value: details.medical.checkup },
      { label: "Guides", value: details.medical.guide },
      { label: "Emergency", value: details.medical.emergency }
    );
  }
  return rows;
}

/** What the package covers, as dark cards under photo banners. */
export default function TrailPackage({ trail, banners }) {
  const { details } = trail;
  if (!details) {
    return null;
  }
  const support = supportRows(details);
  const hasStay = details.accommodation?.length > 0 || support.length > 0;

  return (
    <section
      aria-labelledby="trail-package-title"
      className="relative isolate scroll-mt-20 py-20 lg:py-28"
      id="trail-package"
    >
      <div aria-hidden="true" className={`${PUBLIC_PAPER_TEXTURE} -z-10`} />
      <div className={PUBLIC_FRAME}>
        <h2 className={PUBLIC_SECTION_TITLE} id="trail-package-title">
          Package details
        </h2>
        <div className="mt-12 grid gap-6 lg:grid-cols-2 lg:items-start">
          {details.inclusions?.length ? (
            <PublicBannerCard
              as="article"
              banner={banners.included}
              icon={Check}
              sizes="(max-width: 1023px) 100vw, 680px"
              title={<h3 className={BANNER_CARD_TITLE}>What&apos;s included</h3>}
            >
              <MarkedList included items={details.inclusions} />
            </PublicBannerCard>
          ) : null}
          {details.exclusions?.length ? (
            <PublicBannerCard
              as="article"
              banner={banners.excluded}
              icon={Minus}
              sizes="(max-width: 1023px) 100vw, 680px"
              title={<h3 className={BANNER_CARD_TITLE}>Not included</h3>}
            >
              <MarkedList included={false} items={details.exclusions} />
            </PublicBannerCard>
          ) : null}
          {hasStay ? (
            <div className="lg:col-span-2">
              <PublicBannerCard
                as="article"
                banner={banners.stay}
                icon={BedDouble}
                sizes="(max-width: 1439px) 100vw, 1360px"
                title={<h3 className={BANNER_CARD_TITLE}>Stay and support</h3>}
              >
                <div className="mt-5 grid gap-10 lg:grid-cols-2 lg:gap-14">
                  {details.accommodation?.length ? (
                    <TrailFactRows
                      rows={details.accommodation.map((item) => ({
                        label: item.type,
                        value: item.desc,
                      }))}
                      tone="night"
                    />
                  ) : null}
                  {support.length > 0 ? <TrailFactRows rows={support} tone="night" /> : null}
                </div>
              </PublicBannerCard>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
