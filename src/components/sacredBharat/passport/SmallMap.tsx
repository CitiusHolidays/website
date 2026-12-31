"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { SacredSite } from "@/data/sacredBharat/sites";
import SacredMap from "../map/SacredMap";
import styles from "./passport.module.css";
import type { PassportView } from "./places";

const NOBODY: ReadonlySet<string> = new Set();
const SPAN_DEGREES = 7;
const START_BEFORE = "200px";

/** The lamps of one collection or circuit, as a still picture. It is drawn when it comes near. */
export function SmallMap({ sites, view }: { sites: readonly SacredSite[]; view: PassportView }) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const [isNear, setIsNear] = useState(false);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsNear(true);
          watch.disconnect();
        }
      },
      { rootMargin: START_BEFORE }
    );
    watch.observe(host);
    return () => watch.disconnect();
  }, []);
  const state = useMemo(
    () => ({
      dimmed: NOBODY,
      labels: [],
      lit: view.visitedIds,
      picked: null,
      planned: view.wishIds,
      route: [],
    }),
    [view]
  );
  return (
    <span aria-hidden="true" className={styles.smallMap} ref={hostRef}>
      {isNear ? (
        <SacredMap
          minRadius={4.6}
          padding={22}
          places={sites}
          spanDegrees={SPAN_DEGREES}
          state={state}
        />
      ) : null}
    </span>
  );
}
