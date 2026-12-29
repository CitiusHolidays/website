"use client";

import { type ComponentType, useEffect, useState, useSyncExternalStore } from "react";
import type { LateCode } from "@/lib/portal/lateCode";

const noChanges = () => () => undefined;
const inBrowser = () => false;
const onServer = () => true;

/** True for as long as this part lives, if it came as HTML from the server. */
function useCameFromServer() {
  const fromServer = useSyncExternalStore(noChanges, inBrowser, onServer);
  return useState(fromServer)[0];
}

/**
 * A part of a page whose code loads on its own. React holds back whatever replaces a Suspense fallback
 * until 300 ms after that fallback showed, so a page opened by a press waits in ordinary state: at once
 * there when its code is, and else as soon as it comes. `FromServer` is the same part through
 * `next/dynamic`. It draws the page's HTML, and hands code that cannot load to the error screen.
 */
export function lateView<Props extends object>({
  FromServer,
  late,
  Loading,
}: {
  FromServer: ComponentType<Props>;
  late: LateCode<ComponentType<Props>>;
  Loading: ComponentType;
}) {
  function LoadedInBrowser(props: Props) {
    const { code: View, status } = useSyncExternalStore(late.subscribe, late.read, late.read);
    // Drawn anew by "Try again", it may still read the last failure, which is no answer to this try.
    const [hasTried, setHasTried] = useState(false);
    useEffect(() => {
      late.need().then(() => setHasTried(true));
    }, []);
    if (View) {
      return <View {...props} />;
    }
    return status === "failed" && hasTried ? <FromServer {...props} /> : <Loading />;
  }
  return function LateView(props: Props) {
    return useCameFromServer() ? <FromServer {...props} /> : <LoadedInBrowser {...props} />;
  };
}
