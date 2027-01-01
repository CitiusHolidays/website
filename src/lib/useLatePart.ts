"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Loads a part of the page that somebody needs. When it does not come, the page stays and the part is
 * asked for again: when the line is back, on the next page, and when `retry` is called. `load` belongs
 * outside the component, and `what` names the part in the browser's console.
 */
export function useLatePart<Part>(what: string, load: () => Promise<Part>) {
  const pathname = usePathname();
  const [loaded, setLoaded] = useState<{ part: Part } | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const retry = () => {
    setHasFailed(false);
    setTurn((now) => now + 1);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: A new page or turn asks again.
  useEffect(() => {
    if (loaded) {
      return;
    }
    let isHere = true;
    load().then(
      (part) => {
        if (isHere) {
          setLoaded({ part });
        }
      },
      (error) => {
        console.error(`Did not load: ${what}.`, error);
        if (isHere) {
          setHasFailed(true);
        }
      }
    );
    const askAgain = () => setTurn((now) => now + 1);
    window.addEventListener("online", askAgain);
    return () => {
      isHere = false;
      window.removeEventListener("online", askAgain);
    };
  }, [load, loaded, pathname, turn, what]);

  return { hasFailed: hasFailed && !loaded, part: loaded?.part ?? null, retry };
}
