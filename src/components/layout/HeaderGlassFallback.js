// The frosted Citius-blue pane: the header glass on touch devices, and the pane
// shown while the liquid glass chunk loads (or if it never does). Plain CSS, so it
// costs no JavaScript and its backdrop blur stays on the GPU. As the dynamic
// loading placeholder it is rendered without `visible` and stays shown.
export function HeaderGlassFallback({ visible = true }) {
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 -z-10 rounded-full border border-white/15 bg-[#102a83]/55 shadow-[inset_0_1px_0_rgb(255_255_255/0.28),inset_0_-1px_0_rgb(255_255_255/0.08),0_22px_48px_-24px_rgb(4_12_48/0.7)] backdrop-blur-[6px] backdrop-brightness-[0.6] backdrop-saturate-[1.7] transition-opacity duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none [@media(prefers-reduced-transparency:reduce)]:bg-[#102a83] [@media(prefers-reduced-transparency:reduce)]:backdrop-filter-none [@supports_not_((backdrop-filter:blur(1px))_or_(-webkit-backdrop-filter:blur(1px)))]:bg-[#102a83]/95 ${
        visible ? "opacity-100" : "opacity-0"
      }`}
    />
  );
}
