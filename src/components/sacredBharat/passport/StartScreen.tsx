"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { SITES } from "@/data/sacredBharat/sites";
import SacredMap from "../map/SacredMap";
import { GoArrow, LampPicture, PASSPORT, PLACES, ScreenTitle } from "./GameParts";
import { usePassport } from "./passport";
import styles from "./passport.module.css";
import { PLACE_COUNT } from "./places";
import { useMedia } from "./useMedia";

const NOBODY: ReadonlySet<string> = new Set();

/** Where a newcomer begins: what this is, and one button in. */
export default function StartScreen() {
  const { visits } = usePassport();
  const router = useRouter();
  const hasMouse = useMedia("(hover: hover) and (pointer: fine)");
  const [picked, setPicked] = useState<string | null>(null);
  const hasVisits = visits.length > 0;

  // Someone who has started gets their passport. The start page is for newcomers.
  useEffect(() => {
    if (hasVisits) {
      router.replace(PASSPORT);
    }
  }, [hasVisits, router]);

  const mapState = useMemo(
    () => ({ dimmed: NOBODY, labels: [], lit: NOBODY, picked, planned: NOBODY, route: [] }),
    [picked]
  );

  return (
    <>
      <section className={styles.hero} data-map-stage="">
        <SacredMap
          isLive
          padding={hasMouse ? 24 : 8}
          places={SITES}
          press={
            hasMouse
              ? { onHover: setPicked, onPick: ([nearest]) => setPicked(nearest ?? null) }
              : undefined
          }
          state={mapState}
        />
        <div className={styles.heroGrid}>
          <div className={`${styles.heroText} ${styles.alone}`} data-map-avoid="">
            <ScreenTitle>A passport for India’s sacred places</ScreenTitle>
            <p>
              Each of these {PLACE_COUNT} lamps is a temple or tirtha. Mark the ones you have been
              to and they light up. You earn points and badges, and see where to go next.
            </p>
            <div className={styles.actions}>
              <Link className={styles.go} href={PLACES}>
                Start my passport
                <GoArrow />
              </Link>
            </div>
            <p className={styles.small}>Free to play. No sign-in.</p>
          </div>
          <div className={styles.room} data-map-room="" />
        </div>
      </section>
      <section className={styles.light}>
        <div className={`${styles.inner} ${styles.how}`}>
          <h2>How it works</h2>
          <ol>
            <li>
              <LampPicture look="unlit" />
              <h3>Find a place</h3>
              <p>Search, or tap a lamp on the map.</p>
            </li>
            <li>
              <LampPicture look="lit" />
              <h3>Press “Been here”</h3>
              <p>Its lamp lights and you get the points.</p>
            </li>
            <li>
              <LampPicture look="planned" />
              <h3>Press “Want to go”</h3>
              <p>It joins your trip list, and Citius can plan the journey.</p>
            </li>
          </ol>
        </div>
      </section>
    </>
  );
}
