export const kailashTestimonials = [
  {
    id: 1,
    journey: "14-Day Kailash Yatra 2024",
    location: "Delhi",
    name: "Rajesh & Meena Sharma",
    quote:
      "The 14-day route crossed Drolma La Pass — harder than we expected, but the guides kept us moving. Citius handled permits, hotels, and meals. The medical team checked on us daily during acclimatization.",
    rating: 5,
  },
  {
    id: 2,
    journey: "Aerial Darshan 2024",
    location: "Mumbai",
    name: "Anita Desai",
    quote:
      "At 68, I thought my chance to see Kailash had passed. The aerial tour was perfect — I got my darshan without the physical strain. Looking at Kailash from the window seat, I wept with gratitude. The team treated us senior yatris with such respect and patience.",
    rating: 5,
  },
  {
    id: 3,
    journey: "14-Day Kailash Yatra 2023",
    location: "Ahmedabad",
    name: "Vikram Patel",
    quote:
      "I've done many treks in the Himalayas, but nothing prepared me for the energy of Mount Kailash. The Parikrama was challenging but the Citius guides kept us motivated with stories and spiritual context. The Pashupatinath visit at the start set the tone perfectly.",
    rating: 5,
  },
  {
    id: 4,
    journey: "Aerial Darshan 2024",
    location: "Bengaluru",
    name: "Priya & Family",
    quote:
      "We took my 72-year-old father on the aerial tour. The look on his face when he saw Kailash from the sky said everything. Pure vegetarian meals, comfortable hotels, and the window seat guarantee — the logistics were handled well throughout.",
    rating: 5,
  },
];

/** Mount Kailash first, since the route goes around it; then the stops in the order yatris reach them. */
export const sacredSites = [
  {
    description:
      "Rising 6,638 meters into the Tibetan sky, Mount Kailash is sacred to four religions — Hinduism, Buddhism, Jainism, and Bon. No human has ever summited this peak; it remains a sacred space accessible only through the 53-kilometer kora (circumambulation).",
    elevation: "6,638m (peak)",
    id: "kailash",
    image: {
      alt: "Mount Kailash — sacred peak",
      src: "/gallery/spiritual/golden-kailash.webp",
    },
    location: "Tibet",
    name: "Mount Kailash",
    significance:
      "The abode of Lord Shiva, untouched by human climbers, circumambulated by devotees for millennia seeking liberation.",
  },
  {
    description:
      "The Pashupatinath Temple complex, located on the banks of the Bagmati River, is the oldest Hindu temple in Kathmandu. For Kailash yatris, this is the spiritual commencement point — seeking Lord Shiva's blessings before embarking on the journey to his abode.",
    elevation: "1,400m",
    id: "pashupatinath",
    image: {
      alt: "Pashupatinath Temple, Kathmandu",
      src: "/gallery/spiritual/pashupatinath.webp",
    },
    location: "Kathmandu, Nepal",
    name: "Pashupatinath Temple",
    significance:
      "One of the most sacred Shiva temples, the journey begins here with blessings for the yatra ahead.",
  },
  {
    description:
      "Pilgrims perform parikrama, take the sacred bath, and collect holy water at this turquoise lake on the Tibetan plateau.",
    elevation: "4,590m",
    id: "mansarovar",
    image: {
      alt: "Lake Mansarovar beneath the Himalaya",
      src: "/gallery/spiritual/mansarovar-lake.webp",
    },
    location: "Tibet",
    name: "Lake Mansarovar",
    significance:
      "The highest freshwater lake in the world, believed to be the mind of Brahma. A dip here is said to cleanse lifetimes of karma.",
  },
  {
    description:
      "Yama Dwar, the 'Gate of Yama' (the God of Death), marks the symbolic start of the inner journey. Here, yatris ritually 'die' to their old selves before beginning the Parikrama. Beyond this gate, the external world fades and the inner journey intensifies.",
    elevation: "4,700m",
    id: "yamadwar",
    image: {
      alt: "Yama Dwar — gateway to the Kailash Kora",
      src: "/gallery/spiritual/yam-dwar.webp",
    },
    location: "Kailash Kora Start",
    name: "Yama Dwar",
    significance:
      "The Gate of the God of Death — symbolically leaving behind the ego before beginning the sacred circumambulation.",
  },
  {
    description:
      "At 5,650 meters, Drolma La (Goddess Tara Pass) is both the physical and spiritual climax of the Kora. Here, yatris leave offerings, prayers tied to stones, and symbolically release their burdens. The descent past Gaurikunda marks spiritual rebirth.",
    elevation: "5,650m",
    id: "drolmala",
    image: {
      alt: "Drolma La Pass on the Kailash Kora",
      src: "/gallery/spiritual/drolma-la.webp",
    },
    location: "En route Kailash Kora",
    name: "Drolma La Pass",
    significance:
      "The highest point of the Kora, where yatris leave behind prayers, burdens, and ego at the seat of the Goddess.",
  },
  {
    description:
      "Gaurikunda, the lake of Goddess Parvati (Gauri), lies frozen near Drolma La. It represents the divine feminine — the Shakti that complements Shiva's consciousness. Yatris pause here to honor the feminine principle before completing the descent.",
    elevation: "5,400m",
    id: "gaurikunda",
    image: {
      alt: "Gauri Kund near Drolma La",
      src: "/gallery/spiritual/gaurikunda.webp",
    },
    location: "Below Drolma La",
    name: "Gaurikunda",
    significance:
      "The frozen lake associated with Goddess Parvati, representing the divine feminine energy of transformation.",
  },
];

/**
 * The 14-day route as its stated heights, in the order yatris reach them: the itinerary's altitudes
 * (`kailashMansarovar.js`) and the elevations in `sacredSites`. `supportingContent.test.ts` holds it
 * to both. Mount Kailash is not in it, because nobody climbs it.
 */
export const yatraProfile = [
  { metres: 1400, place: "Kathmandu", siteId: "pashupatinath" },
  { metres: 2500, place: "Kodari" },
  { metres: 3750, place: "Nyalam" },
  { metres: 4600, place: "Saga" },
  { metres: 4590, place: "Lake Mansarovar", siteId: "mansarovar" },
  { metres: 4670, place: "Darchen" },
  { metres: 4700, place: "Yama Dwar", siteId: "yamadwar" },
  { metres: 4900, place: "Dirapuk" },
  { metres: 5650, place: "Drolma La Pass", siteId: "drolmala" },
  { metres: 5400, place: "Gaurikunda", siteId: "gaurikunda" },
  { metres: 4760, place: "Juthulpuk" },
  { metres: 4600, place: "Saga" },
  { metres: 3750, place: "Nyalam" },
  { metres: 1400, place: "Kathmandu" },
];
