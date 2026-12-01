"use client";

import { Glass } from "glisse";

// Glisse's Liquid Glass behind the floating header pill. Chromium refracts the
// live page through an SVG displacement backdrop filter; Safari and Firefox get
// Glisse's painted rim over a frosted backdrop. The blur is light and the
// Citius-blue tint is half strength so the page stays visible through the pane;
// dimming the backdrop keeps white navigation text readable over both the
// dark-blue page tops and the light paper sections further down.
const GLASS_STYLE = {
  "--lg-blur": "4px",
  "--lg-gain": "0.6",
  "--lg-saturate": "1.7",
};

// Glisse paints its own fallback for reduced transparency from its neutral
// glass colour, which would wash the blue out; the header asks for solid Citius
// blue instead, and for browsers without backdrop-filter a near-solid blue.
const FALLBACK_CLASSES =
  "[@media(prefers-reduced-transparency:reduce)]:bg-[#102a83]! [@media(prefers-reduced-transparency:reduce)]:bg-none! [@supports_not_((backdrop-filter:blur(1px))_or_(-webkit-backdrop-filter:blur(1px)))]:bg-[#102a83]/95!";

export default function HeaderGlass({ visible }) {
  return (
    <Glass
      aria-hidden="true"
      className={`absolute! pointer-events-none inset-0 -z-10 rounded-full shadow-[0_22px_48px_-24px_rgb(4_12_48/0.7)]! transition-opacity duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${FALLBACK_CLASSES} ${
        visible ? "opacity-100" : "opacity-0"
      }`}
      style={GLASS_STYLE}
      tint="rgb(16 42 131 / 0.5)"
      variant="regular"
    />
  );
}
