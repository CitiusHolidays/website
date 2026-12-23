"use client";

import { useId, useLayoutEffect, useSyncExternalStore } from "react";

interface PortalToolbarClaim {
  id: string;
  main: boolean;
}

// The toolbar sits in the page header and the table in the route below it, so they meet here and not
// through a provider. The newest outlet is the one on screen: a page kept mounted but hidden detaches
// its refs and effects, which takes its outlet and its claims away.
let outlets: readonly HTMLElement[] = [];
let claims: readonly PortalToolbarClaim[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Ref callback for the outlet element. */
export function registerPortalToolbarOutlet(node: HTMLElement | null) {
  if (!node) {
    return;
  }
  outlets = [...outlets, node];
  emit();
  return () => {
    outlets = outlets.filter((outlet) => outlet !== node);
    emit();
  };
}

/** One claim wins outright. Among several, only a single main table does: a shared menu would not say whose it is. */
function claimHolder(): string | undefined {
  const mainClaims = claims.filter((claim) => claim.main);
  const [holder, ...others] = mainClaims.length > 0 ? mainClaims : claims;
  return others.length === 0 ? holder?.id : undefined;
}

/** The toolbar element this part may render into, or null when it has to stay where it is. */
export function usePortalToolbarSlot({
  main,
  wanted,
}: {
  main: boolean;
  wanted: boolean;
}): HTMLElement | null {
  const id = useId();
  useLayoutEffect(() => {
    if (!wanted) {
      return;
    }
    const claim = { id, main };
    claims = [...claims, claim];
    emit();
    return () => {
      claims = claims.filter((other) => other !== claim);
      emit();
    };
  }, [id, main, wanted]);
  return useSyncExternalStore(
    subscribe,
    () => (claimHolder() === id ? (outlets.at(-1) ?? null) : null),
    () => null
  );
}
