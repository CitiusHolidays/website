"use client";

import { useEffect, useRef } from "react";
import { heroMediaDecision } from "@/lib/publicMediaPolicy";
import type { DubaiPainting } from "./dubaiPainting";

type Connection = EventTarget & { effectiveType?: string; saveData?: boolean };

const loadPainting = () => import("./dubaiPainting");

export default function DubaiScene() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    const poster = host?.previousElementSibling;
    const device: Navigator & { connection?: Connection; deviceMemory?: number } = navigator;
    if (
      !(host && poster instanceof HTMLImageElement) ||
      device.hardwareConcurrency <= 4 ||
      (device.deviceMemory ?? 8) <= 2 ||
      !("IntersectionObserver" in window)
    ) {
      return;
    }
    const preference = matchMedia("(prefers-reduced-motion: reduce), (update: slow)");
    const { connection } = device;
    let visible = false;
    let attempted = false;
    let disposed = false;
    let painting: DubaiPainting | undefined;

    const media = () =>
      heroMediaDecision({
        effectiveType: connection?.effectiveType,
        isVisible: visible && !document.hidden,
        prefersReducedMotion: preference.matches,
        saveData: connection?.saveData === true,
      });
    const sync = () => {
      const { load, reason } = media();
      if (painting) {
        host.hidden = !load && reason !== "outside-viewport";
        painting.play(load);
      } else if (load && !attempted) {
        attempted = true;
        // Decode the LCP image before requesting any scene code or artwork.
        poster
          .decode()
          .then(async () => {
            if (disposed || !media().load) {
              attempted = false;
              return;
            }
            const { createDubaiPainting } = await loadPainting();
            const motion = new Image();
            motion.src = "/images/mice/dubai-motion.webp";
            await motion.decode();
            if (disposed || !media().load) {
              attempted = false;
              return;
            }
            painting = createDubaiPainting(host, poster, motion);
            sync();
          })
          .catch(() => {
            // A failed decode or unavailable renderer leaves the painting in place.
          });
      }
    };

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(host.parentElement ?? host);
    document.addEventListener("visibilitychange", sync);
    preference.addEventListener("change", sync);
    connection?.addEventListener("change", sync);
    return () => {
      disposed = true;
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      preference.removeEventListener("change", sync);
      connection?.removeEventListener("change", sync);
      painting?.dispose();
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 motion-reduce:hidden"
      ref={hostRef}
    />
  );
}
