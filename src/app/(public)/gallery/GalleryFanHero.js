import Image from "next/image";
import { imageLabel, loaderFor } from "@/components/ui/GalleryGrid";
import PublicContactCta from "@/components/ui/PublicContactCta";
import { ENGRAVED_HERO_PRIMARY } from "@/components/ui/PublicEngravedHero";
import { PUBLIC_APP_BLUE, PUBLIC_DOODLE_LAYER, PUBLIC_FRAME } from "@/components/ui/publicFrame";
import TornPaperEdge from "./TornPaperEdge";

/**
 * Group photographs from the gallery, left to right across the fan, by asset hash. The Konark
 * group sits in the middle. Missing hashes fall back to the first photographs in the gallery.
 */
const FAN_HASHES = [
  "2965a8c7d491",
  "1c31fcb796ef",
  "c01b3183a57e",
  "745c8d4dfe11",
  "4b4b4510debb",
  "a20366030d53",
  "9b69e220ad98",
];

const FAN_SIZE = FAN_HASHES.length;

function assetHash(item) {
  const file = item?.asset?.url?.split("/").pop() ?? "";
  return file.slice(0, 12);
}

/** The photographs in the fan, with their index in the full gallery. */
function pickFanPhotos(images) {
  const indexed = images
    .map((item, index) => ({ index, item }))
    .filter(({ item }) => item?.asset?.url);
  const byHash = new Map(indexed.map((entry) => [assetHash(entry.item), entry]));
  const picked = FAN_HASHES.flatMap((hash) => (byHash.has(hash) ? [byHash.get(hash)] : []));
  const used = new Set(picked.map((entry) => entry.index));
  for (const entry of indexed) {
    if (picked.length >= FAN_SIZE) {
      break;
    }
    if (!used.has(entry.index)) {
      picked.push(entry);
    }
  }
  return picked;
}

/**
 * Where a card sits: `offset` is its distance from the middle card. Every card turns about one
 * point far below the stack, like a hand of prints, so the fan keeps its shape at every width.
 * Cards deal upwards in turn; the outer pair hides on phones.
 */
function fanStyle(offset) {
  const reach = Math.abs(offset);
  return {
    "--public-enter-delay": `${Math.min(reach * 40, 120)}ms`,
    "--public-glide-from": "0 22%",
    transform: `translateX(-50%) rotate(${offset * 8.5}deg)`,
    transformOrigin: "50% 420%",
    zIndex: 10 - reach,
  };
}

function FanCard({ entry, offset, onOpen }) {
  const label = imageLabel(entry.item, entry.index);
  const src = entry.item.asset.url;
  const isMiddle = offset === 0;
  return (
    <li
      className={`public-glide absolute bottom-0 left-1/2 w-[clamp(9.5rem,24vw,22rem)] fine-hover:hover:z-20! ${Math.abs(offset) > 2 ? "hidden sm:block" : ""}`}
      style={fanStyle(offset)}
    >
      <button
        aria-haspopup="dialog"
        aria-label={`Open ${label}`}
        className="group block w-full cursor-zoom-in rounded-[1rem] bg-white p-1.5 shadow-[0_2px_4px_rgb(4_12_48/0.25),0_30px_50px_-24px_rgb(4_12_48/0.75)] transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] fine-hover:hover:-translate-y-4 focus-visible:outline-2 focus-visible:outline-citius-orange focus-visible:outline-offset-4 motion-reduce:transition-none sm:p-2"
        data-fan-index={entry.index}
        onClick={onOpen}
        type="button"
      >
        <span className="relative block aspect-[4/3] overflow-hidden rounded-[0.6rem] bg-public-night/30">
          <Image
            alt={entry.item.alt || ""}
            className="object-cover"
            fetchPriority={isMiddle ? "high" : "auto"}
            fill
            loader={loaderFor(src)}
            loading={isMiddle ? "eager" : "lazy"}
            sizes="(max-width: 639px) 152px, 24vw"
            src={src}
          />
        </span>
      </button>
    </li>
  );
}

/**
 * The gallery hero: a fan of real Citius group photographs, dealt out on the Citius-blue doodle
 * ground. Each print opens the same viewer as the grid below. Photographs stay photographs.
 */
export default function GalleryFanHero({ images, onOpen }) {
  const fan = pickFanPhotos(images);
  const firstOffset = -((fan.length - 1) / 2);
  const handleOpen = (event) => {
    const index = Number(event.currentTarget.dataset.fanIndex);
    onOpen(index, event.currentTarget.querySelector("img")?.currentSrc || null, "fan");
  };

  return (
    <section
      aria-labelledby="gallery-title"
      className={`relative isolate overflow-hidden ${PUBLIC_APP_BLUE} text-white`}
    >
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10`} />
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10`} />

      <div className={`${PUBLIC_FRAME} pt-28 text-center sm:pt-36 lg:pt-40`}>
        <h1
          className="public-enter font-heading font-semibold text-[clamp(min(2.5rem,23.5vw),5.6vw,4.75rem)] leading-[1] tracking-[-0.04em]"
          id="gallery-title"
        >
          Gallery
        </h1>
        <p className="public-enter mx-auto mt-5 max-w-[40ch] text-pretty text-base text-white/75 leading-7 [--public-enter-delay:60ms] sm:text-lg sm:leading-8">
          Photos from Citius MICE programmes, corporate events, and travel routes.
        </p>
        <div className="public-enter mt-8 flex flex-wrap items-center justify-center gap-3 [--public-enter-delay:120ms]">
          <PublicContactCta className={ENGRAVED_HERO_PRIMARY} size="compact">
            Plan a programme
          </PublicContactCta>
        </div>
      </div>

      {fan.length > 0 ? (
        <ul
          aria-label="Group photographs"
          className="relative mx-auto mt-14 h-[clamp(9.5rem,25vw,23rem)] w-full max-w-[96rem] sm:mt-16"
        >
          {fan.map((entry, position) => (
            <FanCard
              entry={entry}
              key={entry.index}
              offset={firstOffset + position}
              onOpen={handleOpen}
            />
          ))}
        </ul>
      ) : (
        <div className="h-16" />
      )}

      <TornPaperEdge className="relative z-20 -mt-[clamp(1.25rem,3vw,2.75rem)]" />
    </section>
  );
}
