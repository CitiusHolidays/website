export interface TrailPhoto {
  alt: string;
  author: string;
  /** Null for the public domain. */
  licence: string | null;
  source: string;
  src: string;
}

const PHOTOS = "/images/sacred-bharat/001";
const COMMONS = "https://commons.wikimedia.org/wiki/File:";

/** Photos we may use, by circuit. A circuit without one shows its own lamps instead. */
export const TRAIL_PHOTOS = new Map<string, TrailPhoto>([
  [
    "uttarakhand-char-dham",
    {
      alt: "Kedarnath Temple below the mountain",
      author: "Shaq774",
      licence: null,
      source: `${COMMONS}Kedarnath_Temple.jpg`,
      src: `${PHOTOS}/kedarnath.webp`,
    },
  ],
  [
    "varanasi-temples",
    {
      alt: "Boats on the Ganga at Varanasi at sunrise",
      author: "Penyulap",
      licence: "CC BY-SA 3.0",
      source: `${COMMONS}Boat_ride_at_sunrise,_on_the_Ganges,_Varanasi.jpg`,
      src: `${PHOTOS}/varanasi.webp`,
    },
  ],
  [
    "tamil-nadu-temples",
    {
      alt: "Gopuram and tank of the Meenakshi temple, Madurai",
      author: "Vyacheslav Argenberg",
      licence: "CC BY 4.0",
      source: `${COMMONS}Meenakshi_Temple,_Gopuram,_Madurai,_India.jpg`,
      src: `${PHOTOS}/madurai.webp`,
    },
  ],
]);
