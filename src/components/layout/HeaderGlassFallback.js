// The frosted Citius-blue pane shown while the Glisse chunk loads (and if it
// never does), drawn with plain CSS so it costs no JavaScript.
export function HeaderGlassFallback() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-10 rounded-full border border-white/15 bg-[#102a83]/55 shadow-[inset_0_1px_0_rgb(255_255_255/0.28),inset_0_-1px_0_rgb(255_255_255/0.08),0_22px_48px_-24px_rgb(4_12_48/0.7)] backdrop-blur-[6px] backdrop-brightness-[0.6] backdrop-saturate-[1.7] [@media(prefers-reduced-transparency:reduce)]:bg-[#102a83] [@media(prefers-reduced-transparency:reduce)]:backdrop-filter-none [@supports_not_((backdrop-filter:blur(1px))_or_(-webkit-backdrop-filter:blur(1px)))]:bg-[#102a83]/95"
    />
  );
}
