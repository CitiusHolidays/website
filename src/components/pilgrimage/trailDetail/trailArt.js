/**
 * The pictures each trail template draws from. The heroes are flat illustrations in Citius colours,
 * in the same set as the Spiritual Trails hub (generated, with no people in them): the cairn and
 * prayer flags on the kora path, and the charter flight over the range. The route band and the package banners are crops
 * of our own photographs from the spiritual gallery. Coming-soon trails are all in the Kailash
 * region, so they borrow the overland set.
 */
const OVERLAND_ART = {
  band: "/images/pilgrimage/yatra-route-band.webp",
  banners: {
    excluded: "/images/pilgrimage/banner-saga-sunset.webp",
    included: "/images/pilgrimage/banner-mansarovar.webp",
    stay: "/images/pilgrimage/banner-gaurikunda.webp",
  },
  hero: {
    aspect: "2400/1320",
    mobilePosition: "object-[42%_100%]",
    src: "/images/pilgrimage/yatra-kora-citius.webp",
  },
};

const AERIAL_ART = {
  band: null,
  banners: {
    excluded: "/images/pilgrimage/banner-kailash-valley.webp",
    included: "/images/pilgrimage/route-aerial.webp",
    stay: "/images/pilgrimage/banner-gaurikunda.webp",
  },
  hero: {
    aspect: "2400/1240",
    mobilePosition: "object-[40%_100%]",
    src: "/images/pilgrimage/aerial-kailash-citius.webp",
  },
};

export function trailArt(trail) {
  return trail?.layoutVariant === "aerial" ? AERIAL_ART : OVERLAND_ART;
}

// A subtitle written as "Ex-Lucknow | 2N/3D | ..." repeats the tagline; the positioning line
// says something new instead.
export function heroSupportingLine(trail) {
  if (trail.subtitle && !trail.subtitle.includes("|")) {
    return trail.subtitle;
  }
  return trail.positioning ?? null;
}
