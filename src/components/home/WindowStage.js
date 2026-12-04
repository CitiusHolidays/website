"use client";

import { Pause, Play } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import PublicContactCta from "@/components/ui/PublicContactCta";
import { PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { heroMediaDecision } from "@/lib/publicMediaPolicy";
import { cn } from "@/lib/utils";
import Japan from "@/static/places/japan.webp";
import Kashmir from "@/static/places/kashmir.webp";
import styles from "./home.module.css";

const SOURCES = [
  { media: "(max-width: 768px)", src: "/hero-sm.mp4" },
  { media: undefined, src: "/hero.mp4" },
];

// A one-percent band at the top of the viewport. A zone sentinel "intersects" while the scroll
// position sits inside the zone, so the observers report scroll ranges without a scroll listener.
const TOP_LINE = { rootMargin: "0px 0px -99% 0px", threshold: 0 };

const CABIN_TITLE =
  "max-w-[20ch] text-balance font-heading font-semibold text-[clamp(1.75rem,3.3vw,3.1rem)] text-public-night leading-[1.04] tracking-[-0.035em]";
const CABIN_BODY = "max-w-[32rem] text-pretty text-public-muted leading-relaxed lg:text-lg";
const CABIN_TEXT =
  "Flights, visas, hotels, venues, transfers and the people who meet you there. You tell us what the trip is for, and we take it from there.";

// Whether the film may run right now. A viewer's explicit Play overrides the play zones but still
// needs the stage near the viewport; an explicit Pause always wins.
function filmAllowed(intent, zones) {
  if (intent === "playing") {
    return zones.near;
  }
  if (intent === "paused") {
    return false;
  }
  return scrollStageActive() ? zones.top || zones.park : zones.half;
}

// Past the zoom, the window stops being animated so the browser redraws it at its real size
// instead of holding tiles drawn for the zoom's largest scale. Below the zone counts as settled too.
function markSettled(stage, entry) {
  if (!(stage && entry)) {
    return;
  }
  const settled =
    entry.isIntersecting || entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 0);
  stage.toggleAttribute("data-settled", settled);
}

function scrollStageActive() {
  return (
    globalThis.CSS?.supports?.("animation-timeline: view()") === true &&
    !globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export default function WindowStage() {
  const trackRef = useRef(null);
  const stageRef = useRef(null);
  const zoneTopRef = useRef(null);
  const zoneHeroRef = useRef(null);
  const zoneParkRef = useRef(null);
  const zoneSettledRef = useRef(null);
  const videoRef = useRef(null);
  const syncRef = useRef(null);
  const heroCopyRef = useRef(null);
  const heroShownRef = useRef(true);
  const intentRef = useRef("auto");
  const [loadMedia, setLoadMedia] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);

  useEffect(() => {
    const reducedMotion = globalThis.matchMedia("(prefers-reduced-motion: reduce)");
    const connection =
      navigator.connection ?? navigator.mozConnection ?? navigator.webkitConnection;
    const zones = { half: false, near: false, park: false, top: true };
    let loaded = false;

    // The film plays only while nothing glassy sits over it: at the very top before the header
    // turns to glass, or once the window sits below the header. Everything else pauses it.
    const sync = () => {
      const decision = heroMediaDecision({
        effectiveType: connection?.effectiveType,
        isVisible: zones.near,
        prefersReducedMotion: reducedMotion.matches,
        saveData: connection?.saveData === true,
      });
      if (decision.load && !loaded) {
        loaded = true;
        setLoadMedia(true);
        return;
      }
      const video = videoRef.current;
      if (!(video && loaded)) {
        return;
      }
      const shouldPlay =
        decision.load &&
        filmAllowed(intentRef.current, zones) &&
        document.visibilityState === "visible";
      if (shouldPlay && video.paused) {
        video.play().catch(() => {
          // Autoplay refusal keeps the still image; the control still offers Play.
        });
      } else if (!(shouldPlay || video.paused)) {
        video.pause();
      }
    };
    syncRef.current = sync;

    let nearObserver = null;
    let lineObserver = null;
    let settledObserver = null;
    if ("IntersectionObserver" in globalThis) {
      nearObserver = new globalThis.IntersectionObserver(
        ([entry]) => {
          zones.near = entry?.isIntersecting === true;
          zones.half = (entry?.intersectionRatio ?? 0) >= 0.5;
          sync();
        },
        { rootMargin: "160px 0px", threshold: [0, 0.5] }
      );
      lineObserver = new globalThis.IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.target === zoneTopRef.current) {
            zones.top = entry.isIntersecting;
          } else if (entry.target === zoneParkRef.current) {
            zones.park = entry.isIntersecting;
          } else {
            heroShownRef.current = entry.isIntersecting;
          }
        }
        sync();
      }, TOP_LINE);
      nearObserver.observe(stageRef.current);
      for (const zone of [zoneTopRef, zoneHeroRef, zoneParkRef]) {
        lineObserver.observe(zone.current);
      }
      settledObserver = new globalThis.IntersectionObserver(
        ([entry]) => markSettled(stageRef.current, entry),
        TOP_LINE
      );
      settledObserver.observe(zoneSettledRef.current);
    } else {
      zones.near = true;
      zones.half = true;
      sync();
    }

    document.addEventListener("visibilitychange", sync);
    reducedMotion.addEventListener?.("change", sync);
    connection?.addEventListener?.("change", sync);
    return () => {
      nearObserver?.disconnect();
      lineObserver?.disconnect();
      settledObserver?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      reducedMotion.removeEventListener?.("change", sync);
      connection?.removeEventListener?.("change", sync);
    };
  }, []);

  useEffect(() => {
    if (!loadMedia) {
      return;
    }
    videoRef.current?.load();
    syncRef.current?.();
  }, [loadMedia]);

  const togglePlayback = () => {
    intentRef.current = isPlaying ? "paused" : "playing";
    syncRef.current?.();
  };

  // Keyboard focus on the faded headline or its links brings the opening back into view, so a
  // focused control is never invisible over the cabin wall.
  useEffect(() => {
    const heroCopy = heroCopyRef.current;
    const revealHero = () => {
      if (heroShownRef.current || !scrollStageActive() || !trackRef.current) {
        return;
      }
      const top = trackRef.current.getBoundingClientRect().top + globalThis.scrollY;
      globalThis.scrollTo({ behavior: "instant", top });
    };
    heroCopy?.addEventListener("focusin", revealHero);
    return () => heroCopy?.removeEventListener("focusin", revealHero);
  }, []);

  return (
    <>
      <section aria-labelledby="home-title" className={styles.track} ref={trackRef}>
        <span aria-hidden="true" className={cn(styles.zone, styles.zoneTop)} ref={zoneTopRef} />
        <span aria-hidden="true" className={cn(styles.zone, styles.zoneHero)} ref={zoneHeroRef} />
        <span aria-hidden="true" className={cn(styles.zone, styles.zonePark)} ref={zoneParkRef} />
        <span
          aria-hidden="true"
          className={cn(styles.zone, styles.zoneSettled)}
          ref={zoneSettledRef}
        />

        <div className={styles.stage} ref={stageRef}>
          <div aria-hidden="true" className={styles.wall} />
          <div aria-hidden="true" className={styles.panel}>
            <div className={styles.bezel}>
              <div className={styles.windowBox}>
                <div className={styles.videoLayer}>
                  <Image
                    alt=""
                    className="object-cover"
                    fill
                    placeholder="blur"
                    preload
                    sizes="100vw"
                    src={Kashmir}
                  />
                  <video
                    className={cn(
                      "absolute inset-0 size-full object-cover transition-opacity duration-500 ease-out motion-reduce:transition-none",
                      hasFrame ? "opacity-100" : "opacity-0"
                    )}
                    loop
                    muted
                    onPause={() => setIsPlaying(false)}
                    onPlay={() => setIsPlaying(true)}
                    onPlaying={() => setHasFrame(true)}
                    playsInline
                    preload="none"
                    ref={videoRef}
                    tabIndex={-1}
                  >
                    {loadMedia
                      ? SOURCES.map((source) => (
                          <source
                            key={source.src}
                            media={source.media}
                            src={source.src}
                            type="video/mp4"
                          />
                        ))
                      : null}
                  </video>
                  <div className={styles.videoShade} />
                </div>
                <div className={cn(styles.glass, styles.liveOnly)} />
                <div className={cn(styles.blind, styles.liveOnly)} />
                <div className={styles.pane} />
              </div>
            </div>
          </div>

          <div className={cn(styles.heroCopy, styles.heroOut)} ref={heroCopyRef}>
            <div className={PUBLIC_FRAME}>
              <div className="max-w-[36rem]">
                <h1
                  className="max-w-[16ch] text-balance font-heading font-semibold text-[clamp(1.9rem,3.9vw,3.5rem)] text-white leading-[1.02] tracking-[-0.04em]"
                  id="home-title"
                >
                  Wherever you&apos;re headed, we plan the whole trip.
                </h1>
                <p className="mt-4 max-w-[30rem] text-pretty text-[0.9375rem] text-white/88 leading-relaxed sm:text-base">
                  Holidays, corporate travel, conferences, incentive trips and pilgrimages, planned
                  by our teams in Mumbai, Kolkata and Bangalore since 2016.
                </p>
                <PublicContactCta className="mt-6 sm:mt-7">Plan your trip</PublicContactCta>
              </div>
            </div>
          </div>

          <div className={cn(styles.cabinCopy, styles.cabinIn)}>
            <h2 className={CABIN_TITLE}>One team looks after every part of your trip.</h2>
            <p className={cn(CABIN_BODY, "mt-3 sm:mt-5 max-md:[@media(max-height:720px)]:hidden")}>
              {CABIN_TEXT}
            </p>
          </div>

          {loadMedia ? (
            <div className={cn(styles.control, "z-10")}>
              <button
                aria-label={isPlaying ? "Pause the film" : "Play the film"}
                className="grid size-11 place-items-center rounded-full bg-public-night/85 text-white shadow-[0_12px_30px_-12px_rgb(0_0_0/0.55)] transition-colors fine-hover:hover:bg-public-night focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2"
                onClick={togglePlayback}
                type="button"
              >
                {isPlaying ? (
                  <Pause aria-hidden="true" fill="currentColor" size={15} strokeWidth={0} />
                ) : (
                  <Play aria-hidden="true" fill="currentColor" size={15} strokeWidth={0} />
                )}
              </button>
            </div>
          ) : null}
        </div>
      </section>

      <section
        aria-labelledby="home-cabin-static"
        className={cn(styles.cabinStatic, "bg-public-paper")}
      >
        <div
          className={cn(PUBLIC_FRAME, "grid items-center gap-12 py-20 md:grid-cols-12 md:py-28")}
        >
          <div
            aria-hidden="true"
            className="mx-auto w-[min(19rem,66vw)] md:col-span-4 md:col-start-2"
          >
            <div className={styles.staticPanel}>
              <div className={styles.staticBezel}>
                <div className={styles.staticGlass}>
                  <Image
                    alt=""
                    className="object-cover object-[28%_50%]"
                    fill
                    sizes="(min-width: 768px) 15rem, 50vw"
                    src={Japan}
                  />
                  <div className={styles.glass} />
                  <div className={styles.blind} />
                  <div className={styles.pane} />
                </div>
              </div>
            </div>
          </div>
          <div className="md:col-span-6 md:col-start-7">
            <h2 className={CABIN_TITLE} id="home-cabin-static">
              One team looks after every part of your trip.
            </h2>
            <p className={cn(CABIN_BODY, "mt-5")}>{CABIN_TEXT}</p>
          </div>
        </div>
      </section>
    </>
  );
}
