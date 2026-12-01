"use client";

import dynamic from "next/dynamic";
import { HeaderGlassFallback } from "./HeaderGlassFallback";

// Glisse's Liquid Glass is about 48 KB gzipped, so it loads on the client the
// first time the header turns to glass, never during the first paint.
export const HeaderGlass = dynamic(() => import("./HeaderGlass"), {
  loading: HeaderGlassFallback,
  ssr: false,
});
