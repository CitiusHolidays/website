import Andaman from "@/static/destinations/andaman.webp";
import Bali from "@/static/destinations/bali.webp";
import Dubai from "@/static/destinations/dubai.webp";
import Goa from "@/static/destinations/goa.webp";
import Japan from "@/static/destinations/japan.webp";
import Kerala from "@/static/destinations/kerala.webp";
import Ladakh from "@/static/destinations/ladakh.webp";
import Singapore from "@/static/destinations/singapore.webp";
import Switzerland from "@/static/destinations/switzerland.webp";
import Udaipur from "@/static/destinations/udaipur.webp";

// The home page's own place list. It is display copy only: the canonical destination facts that
// the Concierge reads stay in the public data module. The photographs are generated illustrations
// of each place, not photos from Citius trips.
export const HOME_ABROAD = [
  {
    description:
      "A skyline built for big events, desert dunes an hour away, and a short flight from most Indian cities. Large convention venues, beach resorts and evening dhow cruises suit conferences, incentive trips and family holidays alike.",
    image: Dubai,
    name: "Dubai",
  },
  {
    description:
      "A compact city where convention centres, gardens, food streets and theme parks sit minutes apart. Easy for first-time travellers and large groups, with plenty for families once the meetings end.",
    image: Singapore,
    name: "Singapore",
  },
  {
    description:
      "Terraced rice fields, cliffside temples and beach villas across the island. Bali suits relaxed incentive trips, wellness retreats and honeymoons, with resorts that can host a gala dinner on the sand.",
    image: Bali,
    name: "Bali",
  },
  {
    description:
      "Lakes, alpine villages and mountain railways that are part of the trip, not just the transfer. A favourite for summer holidays and premium incentive groups, with Zurich, Lucerne and Interlaken as easy bases.",
    image: Switzerland,
    name: "Switzerland",
  },
  {
    description:
      "Bullet trains link Tokyo, Kyoto and Osaka, so one trip can take in neon cities, old temples and autumn gardens. Punctual trains and attentive service make it a strong pick for executive retreats.",
    image: Japan,
    name: "Japan",
  },
];

export const HOME_INDIA = [
  {
    description:
      "Lake palaces, heritage hotels and sunset boat rides on Lake Pichola. Udaipur suits destination weddings, leadership offsites and anyone who wants Rajasthan at a gentler pace.",
    image: Udaipur,
    name: "Udaipur",
  },
  {
    description:
      "Houseboats on the backwaters, tea estates in Munnar and quiet beaches at Kovalam and Varkala. A slower trip that suits families, wellness breaks and small incentive groups.",
    image: Kerala,
    name: "Kerala",
  },
  {
    description:
      "Beach resorts with conference halls, water sports by day and live music at night. Goa is a natural fit for beach offsites and long family weekends.",
    image: Goa,
    name: "Goa",
  },
  {
    description:
      "High passes, monasteries and the deep blue of Pangong Lake. Best from May to September, Ladakh suits adventurous groups and road trips, with a day or two set aside to acclimatise.",
    image: Ladakh,
    name: "Ladakh",
  },
  {
    description:
      "White sand at Radhanagar, clear water for snorkelling and diving, and island-hopping by ferry from Port Blair. A good choice for honeymoons, family holidays and small reward trips.",
    image: Andaman,
    name: "Andaman Islands",
  },
];
