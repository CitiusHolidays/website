/**
 * Link-preview cards: the 1200×630 picture WhatsApp, LinkedIn, Slack, iMessage and X show when a page
 * is shared. `bun run social-cards:generate` draws one JPEG per card into public/social/, and each page
 * passes its key to `socialMetadata` so the preview carries that page's own title, text and picture.
 * Next replaces a parent's `openGraph` wholesale, so every field the preview needs is set here.
 */

const SITE_URL = "https://www.citiusholidays.com";
const SITE_NAME = "Citius Holidays";

export const SOCIAL_CARDS = {
  about: {
    alt: "The Citius Holidays team on stage at a company event",
    headline: "One team, three offices.",
    photo: "public/gallery/aboutus.webp",
    // Keep the faces above the headline.
    position: "top",
    subline: "MICE, corporate and leisure travel from Mumbai, Kolkata and Bangalore.",
  },
  blog: {
    alt: "Sigiriya rock in Sri Lanka at sunset",
    headline: "Citius Journal",
    photo: "src/static/places/sri-lanka.webp",
    subline: "Field notes on pilgrimage routes, group journeys, conferences and incentives.",
  },
  contact: {
    alt: "An etching of Dal Lake and the mountains above Srinagar",
    headline: "Get in touch.",
    photo: "public/images/contact/dal-lake-etching.png",
    subline: "Offices in Mumbai, Kolkata and Bangalore.",
  },
  gallery: {
    alt: "Four travel photographs from Phuket, Vietnam, Kuala Lumpur and Shillong",
    headline: "Gallery",
    photos: [
      "src/static/places/phuket.webp",
      "src/static/places/vietnam.webp",
      "src/static/places/kuala-lumpur.webp",
      "src/static/places/shillong.webp",
    ],
    subline: "Photos from our MICE programmes, company events and travel routes.",
  },
  home: {
    alt: "Cherry blossom along a river below Mount Fuji",
    headline: "Wherever you’re headed, we plan the whole trip.",
    photo: "src/static/places/japan.webp",
    subline: "Holidays, company travel, conferences and pilgrimages.",
  },
  mice: {
    alt: "A conference hall full of delegates facing a lit stage",
    headline: "MICE, planned around your brief.",
    photo: "public/gallery/mice.webp",
    subline: "Meetings, incentives, conferences and exhibitions, run by one accountable team.",
  },
  pilgrimage: {
    alt: "An illustration of an aircraft flying past Mount Kailash",
    headline: "Two ways to Kailash.",
    photo: "public/images/pilgrimage/aerial-kailash-citius.webp",
    subline: "Kailash Mansarovar Yatra and aerial darshan, planned by Citius Spiritual Trails.",
  },
  "sacred-bharat": {
    alt: "Five close-up details from sacred places across India",
    headline: "Sacred Bharat",
    // A strip of the five places in the current edition, in quiz order.
    photos: [
      "public/images/sacred-bharat/001/amritsar.webp",
      "public/images/sacred-bharat/001/kedarnath.webp",
      "public/images/sacred-bharat/001/konark.webp",
      "public/images/sacred-bharat/001/madurai.webp",
      "public/images/sacred-bharat/001/varanasi.webp",
    ],
    subline: "Five sacred places. One detail each. How many do you recognise?",
  },
  services: {
    alt: "Whitewashed churches with blue domes above the sea in Santorini",
    headline: "Travel and event services",
    photo: "public/gallery/account/amalfi-santorini/santorini.webp",
    subline: "MICE, visas, events, branding, sporting hospitality and pilgrimage routes.",
  },
};

export function socialCardPath(key) {
  return `/social/${key}.jpg`;
}

/**
 * Open Graph and X metadata for a page, using its own title, description and card. The root title
 * template does not reach these titles, so the brand is added here unless the title already has it.
 */
export function socialMetadata(key, { description, path = "/", title: pageTitle }) {
  const card = SOCIAL_CARDS[key];
  const title = pageTitle.includes("Citius") ? pageTitle : `${pageTitle} | ${SITE_NAME}`;
  const image = { alt: card.alt, height: 630, url: socialCardPath(key), width: 1200 };
  return {
    openGraph: {
      description,
      images: [image],
      locale: "en_US",
      siteName: SITE_NAME,
      title,
      type: "website",
      url: `${SITE_URL}${path === "/" ? "" : path}`,
    },
    twitter: {
      card: "summary_large_image",
      description,
      images: [image.url],
      title,
    },
  };
}
