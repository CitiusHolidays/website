"use client";

import { useSyncExternalStore } from "react";
import { isRuntimeNumber } from "../runtimeValues";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 20_000;

/** To the minute, as "2027-02-09T14:05", so a page left open changes only when the minute does. */
const toMinute = (time) => new Date(time).toISOString().slice(0, 16);

const localMinute = () => {
  const now = new Date();
  return toMinute(now.getTime() - now.getTimezoneOffset() * 60_000);
};

function subscribe(onChange) {
  const timer = setInterval(onChange, CHECK_EVERY_MS);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
}

/**
 * The date and time where the reader is: a phone on a trip shows local time, as the plan does. The
 * server does not know the place, so its page starts with the time in India.
 */
export function useLocalClock(referenceNow) {
  return useSyncExternalStore(subscribe, localMinute, () =>
    isRuntimeNumber(referenceNow) && referenceNow > 0 ? toMinute(referenceNow + IST_OFFSET_MS) : ""
  );
}
