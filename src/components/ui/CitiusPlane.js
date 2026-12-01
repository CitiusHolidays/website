/**
 * The two paper planes from the Citius logo, traced from the customer app's launch-plane artwork so
 * they stay crisp at any size. Each facet keeps the logo's exact fill; a hairline stroke in the same
 * colour closes the seams between facets. Decorative only.
 */

const PLANES = {
  green: {
    facets: [
      { fill: "#bbd630", points: "163,0 0,72 39,80 160,2 161,3 79,88 123,101" },
      { fill: "#72be45", points: "160,3 40,80 40,82 69,118 76,91 79,89 78,88" },
      { fill: "#10ad4b", points: "89,93 80,90 77,91 70,117" },
    ],
    viewBox: "0 0 164 119",
  },
  orange: {
    facets: [
      {
        fill: "#f7941d",
        points: "194,0 0,85 47,94 191,1 192,3 94,104 146,120 153,102 133,99 130,97 161,83",
      },
      { fill: "#f47a1f", points: "191,2 48,94 48,96 83,139 92,106 95,105 93,104" },
      { fill: "#ea3f22", points: "106,109 93,106 84,138" },
    ],
    viewBox: "0 0 195 140",
  },
};

/** `flip` mirrors the plane so it flies up and to the left instead of up and to the right. */
export default function CitiusPlane({ className = "", flip = false, tone = "orange" }) {
  const plane = PLANES[tone];
  return (
    <svg
      aria-hidden="true"
      className={`block h-auto overflow-visible ${flip ? "-scale-x-100" : ""} ${className}`}
      focusable="false"
      viewBox={plane.viewBox}
    >
      {plane.facets.map((facet) => (
        <polygon
          fill={facet.fill}
          key={facet.points}
          points={facet.points}
          stroke={facet.fill}
          strokeLinejoin="round"
          strokeWidth="0.75"
        />
      ))}
    </svg>
  );
}
