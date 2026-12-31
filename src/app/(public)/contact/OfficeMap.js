import { MapPin } from "lucide-react";
import Image from "next/image";
import mapLabels from "@/data/officeMapLabels.json";
import { cn } from "@/lib/utils";

/** Street names take the colours of the map they sit on, with a halo so the lines never cross them. */
const SKINS = {
  blueprint: "text-[#102a83] [--map-halo:#ffffff]",
  day: "text-[#102a83] [--map-halo:#fdfbf6]",
  night: "text-[#dce8ff] [--map-halo:#0c112b]",
};
const SKIN = "day";

const HALO =
  "[text-shadow:0_0_3px_var(--map-halo),0_0_3px_var(--map-halo),0_0_4px_var(--map-halo),0_0_5px_var(--map-halo),0_0_6px_var(--map-halo)]";

/**
 * A street map around one office, drawn ahead of time by scripts/generate-office-maps.ts and served
 * from this site: no map service is contacted, and it needs no script, WebGL or motion. The picture
 * loads when the card comes near the screen.
 */
export default function OfficeMap({ office }) {
  const labels = mapLabels[office.id] ?? [];
  return (
    <figure
      className={cn(
        "relative mt-6 aspect-[5/3] overflow-hidden rounded-2xl bg-(--map-halo) ring-1 ring-white/12",
        SKINS[SKIN]
      )}
    >
      <Image
        alt={`Map of the streets around the Citius office in ${office.city}, with a pin on the office. ${office.address.contact}`}
        className="object-cover"
        fill
        src={`/images/contact/map-${office.id}-${SKIN}.png`}
        // Four flat colours: recompressing the lines makes the file twice as big and blurs them.
        unoptimized
      />
      <div aria-hidden="true">
        {labels.map((label) => (
          <span
            className={cn(
              "absolute whitespace-nowrap font-semibold text-[0.6875rem] leading-none",
              HALO
            )}
            key={label.text}
            style={{
              left: `${label.left}%`,
              top: `${label.top}%`,
              transform: `translate(-50%, -50%) rotate(${label.angle}deg)`,
            }}
          >
            {label.text}
          </span>
        ))}
        <span className="absolute top-1/2 left-1/2 grid size-9 -translate-x-1/2 -translate-y-full place-items-center rounded-full rounded-br-none bg-citius-orange shadow-[0_6px_16px_rgb(4_12_48/0.45)] ring-2 ring-public-night [rotate:45deg]">
          <MapPin className="size-4.5 text-public-night [rotate:-45deg]" strokeWidth={2.25} />
        </span>
      </div>
      <figcaption className="absolute right-0 bottom-0 rounded-tl-lg bg-public-night/85 text-[0.6875rem] text-white">
        <a
          className="inline-flex min-h-6 items-center px-2 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:-outline-offset-2"
          href="https://www.openstreetmap.org/copyright"
          rel="noopener noreferrer"
          target="_blank"
        >
          © OpenStreetMap contributors
        </a>
      </figcaption>
    </figure>
  );
}
