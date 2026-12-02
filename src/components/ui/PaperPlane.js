/**
 * The Citius paper plane, drawn nose to the right so a rotation of 0deg flies along +x. The two
 * brand planes differ only in colour; the darker fold gives each one its folded-paper read.
 */
const TONES = {
  blue: {
    body: "var(--color-public-blue)",
    fold: "color-mix(in oklch, var(--color-public-blue) 62%, var(--color-public-night))",
  },
  green: {
    body: "var(--color-public-green)",
    fold: "color-mix(in oklch, var(--color-public-green) 62%, var(--color-public-night))",
  },
  orange: {
    body: "var(--color-public-orange)",
    fold: "var(--color-public-orange-ink)",
  },
};

export default function PaperPlane({ className, tone = "orange" }) {
  const colors = TONES[tone];
  return (
    <svg aria-hidden="true" className={className} focusable="false" viewBox="0 0 48 48">
      <path d="M3 9 L45 24 L3 39 L14 24 Z" fill={colors.body} />
      <path d="M14 24 L45 24 L19 33 Z" fill={colors.fold} />
      <path
        d="M14 24 L45 24"
        stroke="color-mix(in oklch, var(--color-public-night) 25%, transparent)"
        strokeWidth="0.75"
      />
    </svg>
  );
}
