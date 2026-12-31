import type { Metadata } from "next";
import PassportScreen from "@/components/sacredBharat/passport/PassportScreen";
import { socialMetadata } from "@/data/socialCards";

const title = "My sacred places passport";
const description =
  "The sacred places you have been to, your points, badges and circuits, and the next place to visit.";

export const metadata: Metadata = {
  description,
  // Every visitor sees their own passport here, so there is nothing for a search engine to list.
  robots: { follow: true, index: false },
  title,
  ...socialMetadata("sacred-bharat", { description, path: "/sacred-bharat/passport", title }),
};

export default function PassportPage() {
  return <PassportScreen />;
}
