/** What jsdom leaves out and the Staff Workspace asks for. There is no layout, so nothing moves. */
const nothing = () => undefined;

class NoObserver {
  disconnect = nothing;
  observe = nothing;
  takeRecords = () => [];
  unobserve = nothing;
}

Object.assign(globalThis, {
  // A flow never leaves this machine: no mail, no live data.
  fetch: (address: RequestInfo | URL) =>
    Promise.reject(new Error(`A flow may not reach ${String(address)}`)),
  IntersectionObserver: NoObserver,
  matchMedia: (query: string) =>
    Object.assign(new EventTarget(), {
      addListener: nothing,
      // A desktop screen that asks for less motion, so no step waits for an animation.
      matches: query.includes("min-width") || query.includes("reduced-motion: reduce"),
      media: query,
      onchange: null,
      removeListener: nothing,
    }),
  ResizeObserver: NoObserver,
  scrollTo: nothing,
});
Element.prototype.scrollIntoView = nothing;
Element.prototype.scrollTo = nothing;
Element.prototype.getAnimations = () => [];
