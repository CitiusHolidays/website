import type { Metadata } from "next";
import PlacesScreen from "@/components/sacredBharat/passport/PlacesScreen";
import { socialMetadata } from "@/data/socialCards";

const title = "Sacred places of India";
const description =
  "Search 182 temples and tirthas by name, state or tradition, from Char Dham and the Jyotirlingas to Jain tirthas. Mark the ones you have been to.";

export const metadata: Metadata = {
  description,
  title,
  ...socialMetadata("sacred-bharat", { description, path: "/sacred-bharat/places", title }),
};

export default function PlacesPage() {
  return <PlacesScreen />;
}
