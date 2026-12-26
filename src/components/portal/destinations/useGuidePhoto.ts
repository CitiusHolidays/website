"use client";

import { useEffect, useRef, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { TRIP, usePhotoWork } from "../travellerApp/parts/photo/usePhotoDesk";
import type { Guide } from "./destinationWords";

/** A page has one photo. The photo's hooks keep it where a trip keeps its own. */
const NO_GROUPS: never[] = [];

const MENU = '[role="menu"]';
/** Longer than a menu takes to leave (docs/TRANSITION_POLICY.md: 100ms), should it keep the focus. */
const MENU_GONE_MS = 500;

/** Runs `then` now, or, chosen from a menu, once the closing menu has given the focus back to its button. */
function afterMenu(then: () => void) {
  const inMenu = (target: EventTarget | null) =>
    target instanceof Element && target.closest(MENU) !== null;
  if (!inMenu(document.activeElement)) {
    then();
    return;
  }
  const stop = () => {
    clearTimeout(timer);
    document.removeEventListener("focusin", hear);
  };
  const finish = () => {
    stop();
    then();
  };
  const hear = ({ target }: FocusEvent) => {
    if (!inMenu(target)) {
      finish();
    }
  };
  const timer = setTimeout(finish, MENU_GONE_MS);
  document.addEventListener("focusin", hear);
  return stop;
}

/** The page's photo: the file on its way, the point that stays in view, and taking it away. */
export function useGuidePhoto({ id, photo, publishedAt }: Guide) {
  const list = { batches: NO_GROUPS, trip: photo };
  const desk = usePhotoWork({ list, ownerOf: () => ({ destinationGuideId: id }) });
  const { confirm } = usePortalConfirm();
  const [moving, setMoving] = useState(false);
  /** How often moving the point was asked for: each time, the focus goes to the point. */
  const [asked, setAsked] = useState(0);
  const pointRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asked > 0) {
      return afterMenu(() => pointRef.current?.focus());
    }
  }, [asked]);
  const fileRef = useRef<HTMLInputElement>(null);
  /** The buttons beside the photo, which take the focus when what is under them goes. */
  const rowRef = useRef<HTMLDivElement>(null);
  const toRow = () => rowRef.current?.focus({ preventScroll: true });
  return {
    choose: () => fileRef.current?.click(),
    desk,
    fileRef,
    moving: moving && photo !== null,
    pointRef,
    remove: async () => {
      const removed = await confirm({
        confirmLabel: "Remove",
        danger: true,
        message: `It is deleted. A trip without a photo of its own then shows one of Citius's own, or a plain cover.${publishedAt === null ? "" : " Travellers see that straight away."}`,
        onConfirm: () => desk.remove(TRIP),
        title: "Remove this page's photo?",
      });
      if (removed) {
        toRow();
      }
    },
    rowRef,
    setMoving: (next: boolean) => {
      setMoving(next);
      if (next) {
        setAsked((count) => count + 1);
      } else {
        desk.points.drop(TRIP);
        toRow();
      }
    },
  };
}
