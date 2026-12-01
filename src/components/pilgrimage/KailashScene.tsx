"use client";

import { useEffect, useRef, useState } from "react";
import { useHydrationSafeReducedMotion } from "@/lib/useHydrationSafeReducedMotion";

/** three.js and the scene load in their own chunk, only when the scene is about to mount. */
const loadKailashWorld = () => import("./kailashWorld");

/**
 * The Spiritual Trails hero's WebGL layer: Mount Kailash with the kora traced round its base. It
 * sits over the server-rendered picture and fades in once its first frame is drawn. three.js loads
 * after hydration, and never for visitors who ask for reduced motion or whose browser has no
 * WebGL; they keep the picture.
 */
export default function KailashScene() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const reducedMotion = useHydrationSafeReducedMotion();

  useEffect(() => {
    const host = hostRef.current;
    if (reducedMotion || !host) {
      return;
    }
    let cancelled = false;
    let dispose: (() => void) | null = null;
    const mount = async () => {
      const { hasWebGL, mountKailashScene } = await loadKailashWorld();
      if (cancelled || !hasWebGL()) {
        return;
      }
      dispose = mountKailashScene(
        host,
        () => setReady(true),
        () => setReady(false)
      );
    };
    mount().catch(() => {
      // The picture underneath stays; the scene is decorative.
    });
    return () => {
      cancelled = true;
      dispose?.();
      setReady(false);
    };
  }, [reducedMotion]);

  return (
    <div
      aria-hidden="true"
      className={`absolute inset-0 transition-opacity duration-1000 ease-out ${ready ? "opacity-100" : "opacity-0"}`}
      ref={hostRef}
    />
  );
}
