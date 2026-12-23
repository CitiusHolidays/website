import { Compass } from "lucide-react";
import { imagePosition, partOfPhoto } from "../travellerApp/parts/photo/photoCrop";
import type { GuideRow } from "./destinationWords";

const SIZES = {
  large: { height: 200, width: 362 },
  medium: { height: 50, width: 88 },
  small: { height: 40, width: 58 },
} as const;

/** A destination page's photo, cut around the point that must stay in view. */
export function GuidePhoto({
  photo,
  size,
}: {
  photo: GuideRow["photo"];
  size: keyof typeof SIZES;
}) {
  const box = SIZES[size];
  if (!photo) {
    return (
      <span
        aria-hidden="true"
        className="grid max-w-full shrink-0 place-items-center rounded-lg bg-brand-light text-brand-muted"
        style={box}
      >
        <Compass size={size === "large" ? 24 : 16} strokeWidth={1.75} />
      </span>
    );
  }
  const { focus, height, path, width } = photo;
  const { x, y } = imagePosition(partOfPhoto({ height, width }, focus, box));
  return (
    // biome-ignore lint/performance/noImgElement: a storage address of its own, shown at one size.
    <img
      alt=""
      className="block max-w-full shrink-0 rounded-lg bg-brand-light object-cover"
      decoding="async"
      height={box.height}
      loading="lazy"
      src={path}
      style={{ ...box, objectPosition: `${x * 100}% ${y * 100}%` }}
      width={box.width}
    />
  );
}
