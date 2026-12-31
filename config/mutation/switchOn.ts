declare global {
  /** Whether the planted fault with this number is switched on. Only planted code calls it. */
  var __fault: ((id: number) => boolean) | undefined;
}

/** Switches one planted fault on, 0 for none, and answers the set that fills with those a run meets. */
export function switchOn(active: number): Set<number> {
  const reached = new Set<number>();
  globalThis.__fault = (id) => {
    reached.add(id);
    return id === active;
  };
  return reached;
}
