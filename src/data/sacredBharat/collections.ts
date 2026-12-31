/**
 * The 13 collections and what one place in each is worth (owner's decision, 2026-12-30).
 * Points celebrate the circuits a place belongs to. They never rate how sacred it is.
 */
export const COLLECTIONS = [
  {
    description: "The journey to Mount Kailash and Lake Manasarovar in Tibet.",
    id: "kailash",
    name: "Kailash Mansarovar",
    points: 250,
  },
  {
    description: "The four dhams of all India: Badrinath, Dwarka, Puri and Rameswaram.",
    id: "char-dham",
    name: "Char Dham",
    points: 150,
  },
  {
    description:
      "The twelve Jyotirlingas of Shiva. Some traditions name other places for a few of them.",
    id: "jyotirlinga",
    name: "Jyotirlingas",
    points: 120,
  },
  {
    description: "The seven sacred cities, each marked at its best-known shrine.",
    id: "sapta-puri",
    name: "Sapta Puri",
    points: 110,
  },
  {
    description: "Temples and tirthas of the Shvetambara and Digambara Jain traditions.",
    id: "jain",
    name: "Jain temples and tirthas",
    points: 100,
  },
  {
    description: "Badrinath, Kedarnath, Gangotri and Yamunotri.",
    id: "uttarakhand-char-dham",
    name: "Uttarakhand Char Dham",
    points: 100,
  },
  {
    description:
      "Seats of the goddess in India. The traditional lists differ, so this is a selection from several.",
    id: "shakti-peetha",
    name: "Shakti Peethas",
    points: 100,
  },
  {
    description: "Temples of Shiva and Bhairav across India, the Jyotirlingas included.",
    id: "shiva",
    name: "Shiva temples",
    points: 85,
  },
  {
    description: "The five temples where Shiva is worshipped as earth, water, fire, air and space.",
    id: "pancha-bhoota",
    name: "Pancha Bhoota",
    points: 85,
  },
  {
    description: "The six abodes of Murugan in Tamil Nadu.",
    id: "arupadai-veedu",
    name: "Arupadai Veedu",
    points: 85,
  },
  {
    description:
      "Places where families remember their ancestors. A visit counts, not whether a rite was performed.",
    id: "ancestral-rites",
    name: "Pind Daan and Shraddha places",
    points: 80,
  },
  {
    description: "Hindu temples of the five southern states.",
    id: "south",
    name: "South Indian temples",
    points: 70,
  },
  {
    description: "Well-loved shrines from every part of the country.",
    id: "regional",
    name: "Major and regional shrines",
    points: 65,
  },
] as const;

export type CollectionId = (typeof COLLECTIONS)[number]["id"];
