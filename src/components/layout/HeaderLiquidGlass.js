"use client";

import {
  detectChromiumSvgBackdrop,
  GlassStage,
  GlassSurface,
} from "@pavlonekrasov/liquid-glass-web";
import "@pavlonekrasov/liquid-glass-web/styles.css";

// The scrolled header pill, drawn as refracting glass. The engine bends the page
// behind it through a curved bezel (Snell refraction with Cauchy dispersion) and
// tints the body Citius blue. A surface only refracts inside a stage, so the pill
// gets a small in-flow one. The stage is pinned to Chromium's SVG backdrop filter:
// the engine's canvas tier would need the whole page inside the stage, and other
// browsers get the engine's frosted, lit glass instead.
//
// The library's stylesheet is unlayered, so it outranks Tailwind utilities;
// position and stacking go inline to win.
const LAYER_STYLE = {
  inset: 0,
  minHeight: 0,
  position: "absolute",
};

// No specular rim, lower-edge bounce or edge ring: the pill keeps only the
// refraction and the Citius-blue body.
const OPTICS = {
  backBounce: 0,
  bodyOpacity: 0.55,
  brightness: 0.62,
  edgeRingAlpha: 0,
  saturate: 1.7,
  specular: 0,
  tintColor: "rgb(16 42 131)",
};

export default function HeaderLiquidGlass({ visible }) {
  const engine = detectChromiumSvgBackdrop() ? "svg-backdrop" : "frost";
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 transition-opacity duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${
        visible ? "opacity-100" : "opacity-0"
      }`}
    >
      <GlassStage
        adaptiveContrast={false}
        engine={engine}
        fullscreen={false}
        interactive={false}
        style={LAYER_STYLE}
      >
        <GlassSurface
          adaptiveContrast={false}
          frost={4}
          interactive={false}
          optics={OPTICS}
          radius="999px"
          style={LAYER_STYLE}
        />
      </GlassStage>
    </div>
  );
}
