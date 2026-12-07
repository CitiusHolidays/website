"use client";

import { Ticker } from "motion-plus/react";

// Motion+ Ticker clones only what it needs to fill the screen, stops for reduced motion, and traps
// keyboard focus on the original items. A mouse pauses the row so a logo can be read.
export default function LogoTicker({ items, velocity }) {
  return <Ticker gap={12} hoverFactor={0} items={items} overflow velocity={velocity} />;
}
