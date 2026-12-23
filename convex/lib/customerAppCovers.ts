import { v } from "convex/values";

/**
 * The customer app shows each trip on a photo of its destination (ADR 0020): one staff chose
 * (`tripCover`), or else one of Citius's own destination photos on the website, matched by a word
 * in the trip's destination. A destination with no photo returns null and the app draws its own
 * cover. The path is a website path: the app loads it through the website's image optimizer
 * at the phone's pixel width, after the BlurHash and a tiny preview.
 *
 * Only photos at least about 1,000 px tall are listed: covers crop to portrait on 3x screens, so
 * a smaller source would look soft. Goa, Vietnam and Mussoorie need larger photos before they
 * can be added.
 */
export interface DestinationCover {
  /** The point to keep in view when cropping, 0 to 1 from the top left; the centre without one. */
  focus?: { x: number; y: number };
  height?: number;
  path: string;
  /** BlurHash of the photo's centre, so the app shows its colours before any byte arrives. */
  placeholder: string;
  width?: number;
}

const COVERS: readonly (Required<DestinationCover> & { words: readonly string[] })[] = [
  {
    focus: { x: 0.6, y: 0.47 },
    height: 1536,
    path: "/images/event-photo-booth/bali.webp",
    placeholder: "UjHoE?t6V@oKL4NHn~fP?dRlaxj@x^ayaya#",
    width: 1024,
    words: ["bali", "indonesia", "ubud", "seminyak"],
  },
  {
    focus: { x: 0.53, y: 0.21 },
    height: 1536,
    path: "/images/event-photo-booth/dubai.webp",
    placeholder: "UaJRwARPjDt7BtM|n#a}x_Rjt7WXRkt7kDj]",
    width: 1024,
    words: ["dubai", "uae", "abu dhabi", "emirates"],
  },
  {
    focus: { x: 0.66, y: 0.24 },
    height: 1536,
    path: "/images/event-photo-booth/paris.webp",
    placeholder: "UgKL8mfls-oJK-WFs:WVXVWEazofRjn~jZof",
    width: 1024,
    words: ["paris", "france"],
  },
  {
    focus: { x: 0.33, y: 0.3 },
    height: 1536,
    path: "/images/event-photo-booth/kashi.webp",
    placeholder: "UpKKZyR4ngslY8RijDadT2bcWAaekEozbHay",
    width: 1024,
    words: ["varanasi", "kashi", "banaras", "benaras"],
  },
  {
    focus: { x: 0.515, y: 0.29 },
    height: 1536,
    path: "/images/event-photo-booth/ayodhya.webp",
    placeholder: "UZJ[6jxuT0ozB@xatRbIX=kCoJbItSj[aJoK",
    width: 1024,
    words: ["ayodhya"],
  },
  {
    focus: { x: 0.5, y: 0.34 },
    height: 1536,
    path: "/images/event-photo-booth/kedarnath.webp",
    placeholder: "UgGv9jt7ofxuX;a$j[kC%%R,f6a#tna#oJae",
    width: 1024,
    words: ["kedarnath", "char dham", "chardham"],
  },
  {
    focus: { x: 0.6, y: 0.38 },
    height: 1440,
    path: "/gallery/spiritual/golden-kailash.webp",
    placeholder: "UYABO,T2XAt7%%NeWFoJE8V?aeaeE8xXs,Wr",
    width: 1920,
    words: ["kailash", "mansarovar", "manasarovar", "tibet"],
  },
  {
    focus: { x: 0.545, y: 0.47 },
    height: 2560,
    path: "/gallery/spiritual/pashupatinath.webp",
    placeholder: "UVIf-qIn73wM-5X9obxD=FR*Nen%}WWUNxn+",
    width: 1920,
    words: ["kathmandu", "nepal", "pashupatinath"],
  },
  {
    focus: { x: 0.62, y: 0.42 },
    height: 1003,
    path: "/gallery/account/amalfi-santorini/positano.webp",
    placeholder: "U8CZ9CKmAJtmTh-:-o-pI;^+?b%Mt,tT?ajv",
    width: 1568,
    words: ["amalfi", "positano", "italy"],
  },
  {
    focus: { x: 0.655, y: 0.48 },
    height: 992,
    path: "/gallery/account/amalfi-santorini/santorini.webp",
    placeholder: "UXH_lRRjoft7_1NKbIWB~VR+V@oc?HV@aet7",
    width: 1586,
    words: ["santorini", "greece"],
  },
  {
    focus: { x: 0.375, y: 0.44 },
    height: 1152,
    path: "/images/destinations/japan.webp",
    placeholder: "UdJ?$}S$S$t7~VNGRje.GFt7xaofIcjZsmWB",
    width: 1920,
    words: ["japan", "tokyo", "kyoto", "osaka"],
  },
  {
    focus: { x: 0.56, y: 0.77 },
    height: 1440,
    path: "/images/destinations/kashmir.webp",
    placeholder: "UPE;f,-;oLtR?w%Loet7xZofaeoLNLWBR*WB",
    width: 2560,
    words: ["kashmir", "srinagar", "gulmarg", "pahalgam"],
  },
  {
    focus: { x: 0.48, y: 0.42 },
    height: 1280,
    path: "/images/destinations/kuala-lumpur.webp",
    placeholder: "UYCQrrIAoLf8%jaejuj[4.xbWoWCI=WAfPWC",
    width: 1920,
    words: ["kuala lumpur", "malaysia"],
  },
  {
    focus: { x: 0.79, y: 0.3 },
    height: 1021,
    path: "/images/destinations/phuket.webp",
    placeholder: "U~K]_jf*R+j[~BbYWCoLxWkAs:oLX4t6t6j[",
    width: 1920,
    words: ["phuket", "krabi"],
  },
  {
    focus: { x: 0.41, y: 0.42 },
    height: 1080,
    path: "/images/destinations/shillong.webp",
    placeholder: "UqDwp%ITkDj[NMt7R*oL?wRiWAofxuWBazae",
    width: 1920,
    words: ["shillong", "meghalaya"],
  },
  {
    focus: { x: 0.6, y: 0.5 },
    height: 1440,
    path: "/images/destinations/sri-lanka.webp",
    placeholder: "UxHKCFxtWXae}to2WXjswJaKWXj[NHn%WXWV",
    width: 2560,
    words: ["sri lanka", "colombo", "kandy"],
  },
  {
    focus: { x: 0.785, y: 0.38 },
    height: 1446,
    path: "/images/destinations/bangalore.webp",
    placeholder: "USFr#6IUIUtR_N9ZRjt7M|R+oefPoJ%MofRj",
    width: 1920,
    words: ["bangalore", "bengaluru"],
  },
];

export const coverPhotoValidator = v.object({
  focus: v.optional(v.object({ x: v.number(), y: v.number() })),
  height: v.optional(v.number()),
  path: v.string(),
  placeholder: v.string(),
  width: v.optional(v.number()),
});

/** A destination photo or null, as the customer app and Citius Connect receive it. */
export const destinationCoverValidator = v.union(v.null(), coverPhotoValidator);

const NON_LETTER = /[^a-z]+/g;

/** The first destination photo whose word appears, as a whole word, in the destination. */
export function destinationCover(destination: string | null | undefined): DestinationCover | null {
  const text = ` ${(destination ?? "").toLowerCase().replace(NON_LETTER, " ")} `;
  for (const { words, ...cover } of COVERS) {
    if (words.some((word) => text.includes(` ${word} `))) {
      return cover;
    }
  }
  return null;
}
