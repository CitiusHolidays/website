"use client";

import { type RefObject, useEffect, useEffectEvent, useImperativeHandle, useRef } from "react";
import { createLampMap, type LampMap } from "./lampMap";
import styles from "./map.module.css";
import { dress } from "./stage";
import type { LampMapHandle, LampMapOptions, LampMapState, MapPlace } from "./types";

interface SacredMapProps extends LampMapOptions {
  /** The live 3D scene. Small maps leave it out and stay still pictures. */
  isLive?: boolean;
  mapRef?: RefObject<LampMapHandle | null>;
  places: readonly MapPlace[];
  state: LampMapState;
}

/**
 * The lamps on the night water. It is a picture to assistive technology: whoever puts it on a page
 * also offers the same places as a list.
 */
export default function SacredMap({
  isLive = false,
  mapRef,
  minRadius,
  padding,
  places,
  press,
  rise,
  spanDegrees,
  state,
}: SacredMapProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<LampMap | null>(null);
  const isPressable = Boolean(press);
  const hover = useEffectEvent((id: string | null) => press?.onHover(id));
  const pick = useEffectEvent((ids: string[]) => press?.onPick(ids));
  const readState = useEffectEvent(() => state);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const map = createLampMap(
      host,
      places,
      {
        minRadius,
        padding,
        press: isPressable ? { onHover: (id) => hover(id), onPick: (ids) => pick(ids) } : undefined,
        rise,
        spanDegrees,
      },
      { chosen: styles.chosen, name: styles.name }
    );
    map.update(readState());
    currentRef.current = map;
    const undress = dress(map, { isLive, lampCount: places.length });
    return () => {
      currentRef.current = null;
      map.stop();
      undress();
    };
  }, [isLive, isPressable, minRadius, padding, places, rise, spanDegrees]);

  useEffect(() => {
    currentRef.current?.update(state);
  }, [state]);

  useImperativeHandle(
    mapRef,
    (): LampMapHandle => ({
      goHome: () => currentRef.current?.goHome(),
      litPlaces: () => currentRef.current?.litPlaces() ?? [],
      show: (id, zoom) => currentRef.current?.show(id, zoom),
      spotOf: (id) => currentRef.current?.spotOf(id) ?? null,
      stats: () => currentRef.current?.stats() ?? { frames: 0, isDrawing: false, kind: "loading" },
      step: (from, right, down) => currentRef.current?.step(from, right, down) ?? null,
      stop: () => currentRef.current?.stop(),
      update: (next) => currentRef.current?.update(next),
      visit: (id) => currentRef.current?.visit(id),
      zoomBy: (factor) => currentRef.current?.zoomBy(factor),
      zoomLevel: () => currentRef.current?.zoomLevel() ?? 1,
    }),
    []
  );

  return <div className={styles.water} ref={hostRef} />;
}
