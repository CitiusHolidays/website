"use client";

import dynamic from "next/dynamic";
import { createElement, useSyncExternalStore } from "react";
import { HeaderGlassFallback } from "./HeaderGlassFallback";

// The liquid glass engine is a sizeable client chunk, so it loads the first time
// the header turns to glass, never during the first paint.
const LiquidGlass = dynamic(() => import("./HeaderLiquidGlass"), {
  loading: () => createElement(HeaderGlassFallback),
  ssr: false,
});

// Liquid glass refracts through an SVG displacement backdrop filter, which Chromium
// renders on the CPU every scrolled frame. On a 4x-throttled phone profile it
// cost about 15 fps and brought back 117 ms frames over the hero film, so touch
// devices get the GPU-composited frosted pane instead; mouse and trackpad
// devices keep the liquid rim.
const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";

function subscribe(onChange: () => void) {
  const mediaQuery = window.matchMedia(FINE_POINTER_QUERY);
  mediaQuery.addEventListener("change", onChange);
  return () => mediaQuery.removeEventListener("change", onChange);
}

function getSnapshot() {
  return window.matchMedia(FINE_POINTER_QUERY).matches;
}

function getServerSnapshot() {
  return false;
}

export function HeaderGlass({ visible }: { visible: boolean }) {
  const prefersLiquidGlass = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return prefersLiquidGlass
    ? createElement(LiquidGlass, { visible })
    : createElement(HeaderGlassFallback, { visible });
}
