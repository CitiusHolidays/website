import type { Metadata } from "next";
import StartScreen from "@/components/sacredBharat/passport/StartScreen";
import { socialMetadata } from "@/data/socialCards";

const title = "A passport for India’s sacred places";
const description =
  "Mark the temples and tirthas you have been to and watch their lamps light up on a map of India. Earn points and badges, and see where to go next. Free, no sign-in.";

export const metadata: Metadata = {
  description,
  title,
  ...socialMetadata("sacred-bharat", { description, path: "/sacred-bharat", title }),
};

export default function SacredBharatPage() {
  return <StartScreen />;
}
