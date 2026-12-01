import { PUBLIC_FRAME, PUBLIC_PAPER_TEXTURE } from "@/components/ui/publicFrame";
import { claimExact, galleryPhotos } from "./micePhotos";

export const FRAME = PUBLIC_FRAME;

const HERO_PHOTO = "d0e6f60bf81ecb2171e335a6686c21a98c017dd6";

/**
 * Subtle illustrated travel-motif watermark (`public/gallery/bgmice.webp`) tuned for warm light paper.
 */
export const MICE_PAPER_TEXTURE = PUBLIC_PAPER_TEXTURE;

export const PROGRAMME_FORMATS = [
  {
    actionLabel: "Plan a conference",
    body: "Company conferences and dealer meets for 150 to 2,000+ people. Your teams can fly in batches from different cities while we handle hotels, transfers, and the stage schedule.",
    deliverables: [
      "Stage setup, AV, and delegate check-in",
      "Group flights from multiple cities and hotel blocks",
      "Tour managers on site from arrival to departure",
    ],
    id: "conferences",
    image: {
      alt: "Packed corporate conference auditorium facing a wide illuminated keynote stage",
      src: "/gallery/mice.webp",
    },
    summary: "Annual conferences, dealer meets, and product launches.",
    title: "Conferences",
  },
  {
    actionLabel: "Plan a meeting",
    body: "Board offsites, sales reviews, and leadership meets where timing matters. We match the hotel, meeting rooms, meals, and airport pickups to your schedule.",
    deliverables: [
      "Shortlisted hotels and negotiated meeting packages",
      "Flights, room bookings, and airport transfers",
      "Meeting room setup, AV, and an on-site hospitality desk",
    ],
    id: "meetings",
    image: {
      alt: "Kuala Lumpur skyline rising behind a landscaped city park at dusk",
      src: "/images/destinations/kuala-lumpur.webp",
    },
    summary: "Board offsites, leadership meets, and regional reviews.",
    title: "Meetings",
  },
  {
    actionLabel: "Plan an incentive trip",
    body: "Reward trips for top performers and channel partners. We plan itineraries that mix group dinners and excursions with real downtime.",
    deliverables: [
      "Domestic and overseas destination options",
      "Group visas, charter flights, and resort buyouts",
      "Gala dinners, local guides, and custom welcome kits",
    ],
    id: "incentives",
    image: {
      alt: "Emerald bay in Phuket with a private boat framed by limestone cliffs at sunset",
      src: "/images/destinations/phuket.webp",
    },
    summary: "Reward trips for sales teams and channel partners.",
    title: "Incentives",
  },
  {
    actionLabel: "Plan exhibition travel",
    body: "Travel and hospitality for teams working trade shows in India or abroad, so your staff can focus on the booth and your guests are looked after.",
    deliverables: [
      "Flights, visas, and hotels near the exhibition centre",
      "Client dinners and hosted buyer transfers",
      "Quick schedule changes for visiting leadership",
    ],
    id: "exhibitions",
    image: {
      alt: "Mount Fuji framed by spring cherry blossoms in Japan at golden hour",
      src: "/images/destinations/japan.webp",
    },
    summary: "Trade show travel, booth hospitality, and client dinners.",
    title: "Exhibitions",
  },
];

export const PROCESS_STEPS = [
  {
    body: "Tell us roughly how many people are going, when you want to travel, and what the trip is for. You don't need every detail ready.",
    note: "One point of contact",
    title: "Share your details",
  },
  {
    body: "We send hotel options, a day-by-day plan, and a clear per-person cost split across hotels, flights, and visas. Change anything before you confirm.",
    note: "Itemised per-person quote",
    title: "Review your quote",
  },
  {
    body: "Once you sign off, we collect traveller lists, book group flights, handle passports and visas, and assign every hotel room.",
    note: "Flights, rooms, and visas sorted",
    title: "Leave the bookings to us",
  },
  {
    body: "At least one of our tour managers travels with your group to handle airport pickups, check-ins, event days, and the flight home.",
    note: "A tour manager with every group",
    title: "Travel with our team",
  },
  {
    body: "After everyone is back, we close out final bills cleanly and gather feedback from your travellers so next time runs even better.",
    note: "Final billing and feedback",
    title: "Wrap up cleanly",
  },
];

export const GUARANTEES = [
  {
    body: "A sales manager picks up your brief and stays your contact from then on.",
    title: "One person to plan with",
  },
  {
    body: "You see the land, airfare, and visa cost per person while the plan can still change.",
    title: "Clear pricing up front",
  },
  {
    body: "At least one tour manager travels with your group, from the first airport to the flight home.",
    title: "A tour manager on every trip",
  },
  {
    body: "We ask your travellers what worked and what didn't, so the next trip runs better.",
    title: "Feedback after every trip",
  },
];

export const BRIEF_INPUTS = [
  "Approximate group size and departure cities",
  "Where you want to go, or a few places you're comparing",
  "Rough dates and the type of event",
];

const HERO_AUDITORIUM_FALLBACK = {
  alt: "Packed corporate conference auditorium facing a wide illuminated keynote stage",
  hash: "local-mice-hero",
  src: "/gallery/mice.webp",
};

const EXHIBITION_SLOTS = [
  {
    caption: "Annual dealer conference with full stage setup, hotel blocks, and group flights.",
    fallback: {
      alt: "Packed corporate conference auditorium facing a wide illuminated keynote stage",
      src: "/gallery/mice.webp",
    },
    hash: "fee252ddfa00cd29e545f0b193e043aa67a031ad",
    id: "plenary",
    label: "Dealer conferences",
    location: "Dealer conferences",
    objectPosition: "object-[50%_50%]",
    scope: "Conference",
  },
  {
    caption: "European reward trip with city sightseeing and private group dinners.",
    fallback: {
      alt: "Sigiriya rock fortress in golden sunset light in Sri Lanka",
      src: "/images/destinations/sri-lanka.webp",
    },
    hash: "833c016f752c271ddf05b0ddd0a5c8d5d8f0e8ce",
    id: "paris",
    label: "Paris, France",
    location: "Paris, France",
    objectPosition: "object-[50%_72%]",
    scope: "Incentive trip",
  },
  {
    caption: "National dealer meet with flights and city transfers from across India.",
    fallback: {
      alt: "Kuala Lumpur skyline above a green park at twilight",
      src: "/images/destinations/kuala-lumpur.webp",
    },
    hash: "1c31fcb796efff0a60ec7c2102b0dc062f7215b8",
    id: "new-delhi",
    label: "New Delhi, India",
    location: "New Delhi, India",
    objectPosition: "object-[50%_62%]",
    scope: "Dealer meet",
  },
  {
    caption: "Private boat day planned for a sales reward group.",
    fallback: {
      alt: "Emerald bay in Phuket with a private boat at sunset",
      src: "/images/destinations/phuket.webp",
    },
    hash: "97091be6478d71a3810b562b58d97e83fe8bbb71",
    id: "coastal",
    label: "Island trips",
    location: "Island trips",
    objectPosition: "object-[50%_55%]",
    scope: "Incentive trip",
  },
  {
    caption: "Day excursion to Glacier 3000 on an executive reward trip.",
    fallback: {
      alt: "Mount Fuji framed by spring cherry blossoms in Japan",
      src: "/images/destinations/japan.webp",
    },
    hash: "a20366030d53313d3ef7446fca3611a1857152b7",
    id: "switzerland",
    label: "Glacier 3000",
    location: "Glacier 3000, Switzerland",
    objectPosition: "object-[50%_55%]",
    scope: "Incentive trip",
  },
];

/** Curated photography for `/mice` with crisp local fallbacks so off-brand CMS images never appear. */
export function selectMiceEditorialMedia(images) {
  const photos = galleryPhotos(images);
  const claimed = new Set();
  const hero = claimExact(photos, HERO_PHOTO, claimed) ?? HERO_AUDITORIUM_FALLBACK;

  const exhibition = EXHIBITION_SLOTS.map((slot) => {
    const matched = claimExact(photos, slot.hash, claimed);
    return {
      caption: slot.caption,
      id: slot.id,
      label: slot.label,
      location: slot.location,
      objectPosition: slot.objectPosition,
      photo: matched ?? {
        alt: slot.fallback.alt,
        hash: slot.id,
        src: slot.fallback.src,
      },
      scope: slot.scope,
    };
  });

  return { exhibition, hero };
}
