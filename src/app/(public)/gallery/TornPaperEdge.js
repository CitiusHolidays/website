/**
 * A torn sheet of paper laid over the bottom of the blue hero: a darker under-sheet, a white
 * fibre line where the paper tore, and the page's paper in front. The outlines are built once at
 * module load from a fixed seed, so server and client draw the same edge.
 */

const WIDTH = 1440;
const HEIGHT = 100;

function seeded(seed) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

/** Points along a ragged line around `base`, with a slow wave and small sharp tears. */
function tornLine(seed, base, wave, jag) {
  const random = seeded(seed);
  const points = [];
  let x = 0;
  while (x < WIDTH) {
    const swell = Math.sin((x / WIDTH) * Math.PI * 2.6 + seed) * wave;
    points.push([x, base + swell + (random() - 0.5) * jag]);
    x += 9 + random() * 26;
  }
  points.push([WIDTH, base + (random() - 0.5) * jag]);
  return points;
}

function sheetPath(points) {
  const line = points.map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  return `M0 ${HEIGHT}${line}L${WIDTH} ${HEIGHT}Z`;
}

const UNDER_SHEET = sheetPath(tornLine(7, 34, 9, 16));
const FRONT_LINE = tornLine(23, 58, 7, 14);
const FIBRE_SHEET = sheetPath(FRONT_LINE.map(([x, y]) => [x, y - 3.2]));
const FRONT_SHEET = sheetPath(FRONT_LINE);

export default function TornPaperEdge({ className = "" }) {
  return (
    <svg
      aria-hidden="true"
      className={`pointer-events-none block h-[clamp(2.75rem,6.5vw,6rem)] w-full ${className}`}
      focusable="false"
      preserveAspectRatio="none"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
    >
      <path d={UNDER_SHEET} fill="#e9dfc8" />
      <path d={FIBRE_SHEET} fill="#ffffff" />
      <path d={FRONT_SHEET} fill="var(--color-public-paper)" />
    </svg>
  );
}
