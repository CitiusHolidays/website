"use client";

import Image from "next/image";
import { cn } from "@/lib/utils";

const EMPTY_IMAGES = [];
const PREVIEW_LIMIT = 6;

function tileKey(item) {
  return item.asset?._id || item._key || `${item.asset?.url || "gallery"}-${item.alt || "image"}`;
}

/**
 * A six-photograph editorial mosaic: the lead photograph takes a 2x2 block and the rest frame it.
 * Below the large breakpoint the sixth photograph is dropped so the two-column grid never orphans.
 */
export default function GalleryGridSmall({ images = EMPTY_IMAGES, className }) {
  const previews = images.slice(0, PREVIEW_LIMIT);
  const hasFullMosaic = previews.length === PREVIEW_LIMIT;

  return (
    <div className={cn("grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 lg:gap-5", className)}>
      {previews.map((item, index) => {
        const isLead = index === 0 && previews.length > 2;
        const isTrailing = hasFullMosaic && index === PREVIEW_LIMIT - 1;
        return (
          <div
            className={cn(
              "public-media-edge group relative aspect-[4/3] overflow-hidden bg-brand-light",
              isLead && "col-span-2 lg:row-span-2 lg:aspect-auto",
              previews.length === 1 && "col-span-2 aspect-[16/9] lg:col-span-3",
              isTrailing && "hidden lg:block"
            )}
            key={tileKey(item)}
          >
            <Image
              alt={item.alt || ""}
              className="object-cover transition-transform duration-500 ease-out fine-hover:group-hover:scale-[1.03] motion-reduce:transition-none"
              fill
              sizes={isLead ? "(max-width: 1023px) 100vw, 66vw" : "(max-width: 1023px) 50vw, 33vw"}
              src={item.asset?.url || ""}
            />
          </div>
        );
      })}
    </div>
  );
}
