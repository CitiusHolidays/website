import Image from "next/image";
import { getPlateImage } from "./journalContent";

/**
 * A cover's own light as a Citius-blue duotone: a 96px copy of the cover, blurred, keeping only its
 * luminosity over the page blue. Whatever colours the artwork uses, the wash stays in the brand's
 * blue, and the real cover sits on top at its own proportions. Place inside an `isolate` parent.
 * `fade` gathers the wash into a halo around the cover that dissolves, blue included, into the band.
 */
export default function JournalAmbient({ className = "", fade = false, image }) {
  const wash = getPlateImage(image, 96);
  if (!wash) {
    return null;
  }
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 overflow-hidden ${className}`}
    >
      <span
        className={`absolute inset-0 isolate bg-[#102a83] ${fade ? "[mask-image:radial-gradient(closest-side,black_30%,transparent)]" : ""}`}
      >
        <Image
          alt=""
          className="scale-125 object-cover opacity-60 mix-blend-luminosity blur-2xl"
          fill
          sizes="96px"
          src={wash.src}
        />
      </span>
    </span>
  );
}
