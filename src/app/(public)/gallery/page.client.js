"use client";

import GalleryGrid, { GalleryViewer, useGalleryViewer } from "@/components/ui/GalleryGrid";
import PublicPlanningCta from "@/components/ui/PublicPlanningCta";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import GalleryFanHero from "./GalleryFanHero";

const PHOTOS_AT_A_TIME = 12;

export default function GalleryPageClient({ images = [] }) {
  const count = images.length;
  const viewer = useGalleryViewer();

  return (
    <div className="bg-public-paper">
      <GalleryFanHero images={images} onOpen={viewer.open} />

      <section
        aria-labelledby="gallery-photographs-title"
        className="relative isolate scroll-mt-24 pt-10 pb-16 sm:pt-14 sm:pb-20 lg:pb-28"
        id="photographs"
      >
        <div
          aria-hidden="true"
          className={`${PUBLIC_PAPER_TEXTURE} -z-10 opacity-40 [mask-image:linear-gradient(to_bottom,black,transparent_40%)]`}
        />
        <div className={PUBLIC_FRAME}>
          {count > 0 ? (
            <>
              <h2 className="sr-only" id="gallery-photographs-title">
                Photographs
              </h2>
              <GalleryGrid images={images} pageSize={PHOTOS_AT_A_TIME} viewer={viewer} />
            </>
          ) : (
            <>
              <h2 className={PUBLIC_SECTION_TITLE} id="gallery-photographs-title">
                Photographs
              </h2>
              <p className="mt-6 max-w-[48ch] text-lg text-public-muted leading-8">
                The gallery is being updated. Please check back soon.
              </p>
            </>
          )}
        </div>
      </section>

      <GalleryViewer images={images} viewer={viewer} />

      <PublicPlanningCta cta="Talk to the team" title="Planning a programme like these?" />
    </div>
  );
}
