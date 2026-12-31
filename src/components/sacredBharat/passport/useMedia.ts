import { useSyncExternalStore } from "react";

const onServer = () => false;

/** Whether a media query matches. False while the page is still the server's. */
export function useMedia(query: string) {
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    () => window.matchMedia(query).matches,
    onServer
  );
}
