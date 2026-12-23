"use client";

import { useSyncExternalStore } from "react";

/** From here a full page's head is one row: a button coming into it moves nothing below. */
const ONE_ROW_HEAD = "(min-width: 80rem)";

const watchHead = (onChange: () => void) => {
  const query = window.matchMedia(ONE_ROW_HEAD);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

export const useOneRowHead = () =>
  useSyncExternalStore(
    watchHead,
    () => window.matchMedia(ONE_ROW_HEAD).matches,
    () => false
  );
