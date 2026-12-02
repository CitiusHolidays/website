export const PUBLIC_DESTINATIONS_VERSION = "2026-12-02";

export type PublicDestinationRegion = "domestic" | "international";

export interface PublicDestination {
  description: string;
  id: string;
  name: string;
  region: PublicDestinationRegion;
}

// The destinations the public site features. The home page and Citius Concierge both read this
// list, so the places a visitor sees and the places the Concierge can describe stay the same.
// Descriptions are editorial fit, not live inventory or a guaranteed programme.
const PUBLIC_INTERNATIONAL_DESTINATIONS = [
  {
    description:
      "A skyline built for big events, desert dunes an hour away, and a short flight from most Indian cities. Large convention venues, beach resorts and evening dhow cruises suit conferences, incentive trips and family holidays alike.",
    id: "dubai",
    name: "Dubai",
    region: "international",
  },
  {
    description:
      "A compact city where convention centres, gardens, food streets and theme parks sit minutes apart. Easy for first-time travellers and large groups, with plenty for families once the meetings end.",
    id: "singapore",
    name: "Singapore",
    region: "international",
  },
  {
    description:
      "Terraced rice fields, cliffside temples and beach villas across the island. Bali suits relaxed incentive trips, wellness retreats and honeymoons, with resorts that can host a gala dinner on the sand.",
    id: "bali",
    name: "Bali",
    region: "international",
  },
  {
    description:
      "Lakes, alpine villages and mountain railways that are part of the trip, not just the transfer. A favourite for summer holidays and premium incentive groups, with Zurich, Lucerne and Interlaken as easy bases.",
    id: "switzerland",
    name: "Switzerland",
    region: "international",
  },
  {
    description:
      "Bullet trains link Tokyo, Kyoto and Osaka, so one trip can take in neon cities, old temples and autumn gardens. Punctual trains and attentive service make it a strong pick for executive retreats.",
    id: "japan",
    name: "Japan",
    region: "international",
  },
] as const satisfies readonly PublicDestination[];

const PUBLIC_DOMESTIC_DESTINATIONS = [
  {
    description:
      "Lake palaces, heritage hotels and sunset boat rides on Lake Pichola. Udaipur suits destination weddings, leadership offsites and anyone who wants Rajasthan at a gentler pace.",
    id: "udaipur",
    name: "Udaipur",
    region: "domestic",
  },
  {
    description:
      "Houseboats on the backwaters, tea estates in Munnar and quiet beaches at Kovalam and Varkala. A slower trip that suits families, wellness breaks and small incentive groups.",
    id: "kerala",
    name: "Kerala",
    region: "domestic",
  },
  {
    description:
      "Beach resorts with conference halls, water sports by day and live music at night. Goa is a natural fit for beach offsites and long family weekends.",
    id: "goa",
    name: "Goa",
    region: "domestic",
  },
  {
    description:
      "High passes, monasteries and the deep blue of Pangong Lake. Best from May to September, Ladakh suits adventurous groups and road trips, with a day or two set aside to acclimatise.",
    id: "ladakh",
    name: "Ladakh",
    region: "domestic",
  },
  {
    description:
      "White sand at Radhanagar, clear water for snorkelling and diving, and island-hopping by ferry from Port Blair. A good choice for honeymoons, family holidays and small reward trips.",
    id: "andaman",
    name: "Andaman Islands",
    region: "domestic",
  },
] as const satisfies readonly PublicDestination[];

export const PUBLIC_DESTINATIONS = [
  ...PUBLIC_INTERNATIONAL_DESTINATIONS,
  ...PUBLIC_DOMESTIC_DESTINATIONS,
] as const;
