"use client";

import { type ReactNode, Suspense, startTransition, useEffect, useState } from "react";
import {
  answerMouseDown,
  answerPointerDown,
  answerPress,
  HOLD_EARLY_PRESSES,
  replayEarlyPresses,
} from "./earlyPress";

/**
 * React's streaming script holds finished content until 300 ms after the last thing it showed, and
 * keeps that time in `$RT`. Reading a time long past shows the workspace as soon as it arrives. If
 * React renames it, this line does nothing and the hold is back.
 */
const SHOW_ON_ARRIVAL =
  'Object.defineProperty(window,"$RT",{configurable:true,get:()=>-1e6,set(){}})';

/**
 * Shows the loading shell until the signed-in workspace has arrived, then starts the workspace at
 * once. React starts streamed content no sooner than 300 ms after the page began, unless its parent
 * renders again, so this one does when the page has loaded. Doing it as soon as the document is parsed is
 * too early on a slow line: the workspace's own code is still on its way, and the shell comes back over it.
 *
 * The server's page shows its buttons before React answers them. A press in between is held and given
 * again. The wrapper hears every event React answers below it, and takes no part in the layout.
 */
export default function PortalEntry({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback: ReactNode;
}) {
  // The compiler would hand React the same Suspense element again, and the render would do nothing.
  "use no memo";
  const [complete, setComplete] = useState(false);
  const [, setArrived] = useState(false);
  useEffect(() => {
    const check = () => setComplete(document.readyState === "complete");
    check();
    window.addEventListener("load", check);
    return () => window.removeEventListener("load", check);
  }, []);
  useEffect(() => {
    if (!complete) {
      return;
    }
    // One turn later: React's script shows the content in a timer of its own.
    const timer = setTimeout(() => startTransition(() => setArrived(true)), 0);
    return () => clearTimeout(timer);
  }, [complete]);
  useEffect(replayEarlyPresses, []);
  return (
    <>
      <script
        // biome-ignore lint/security/noDangerouslySetInnerHtml: a constant script with no input.
        dangerouslySetInnerHTML={{ __html: `${SHOW_ON_ARRIVAL};${HOLD_EARLY_PRESSES}` }}
        suppressHydrationWarning
        type={"window" in globalThis ? "text/plain" : "text/javascript"}
      />
      <div
        className="contents"
        data-portal-entry
        onClickCapture={answerPress}
        onMouseDownCapture={answerMouseDown}
        onPointerDownCapture={answerPointerDown}
      >
        <Suspense fallback={fallback}>{children}</Suspense>
      </div>
    </>
  );
}
