/** Resolves after `ms`, or never once `signal` aborts. Tests hand in a pretend one. */
export type Wait = (ms: number, signal: AbortSignal) => Promise<void>;

export const waitOnTheClock: Wait = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) {
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  });
