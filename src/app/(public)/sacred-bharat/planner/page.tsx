import type { Metadata } from "next";
import PlannerScreen from "@/components/sacredBharat/passport/PlannerScreen";
import { socialMetadata } from "@/data/socialCards";

const title = "Plan a sacred journey";
const description =
  "Put the sacred places you want to visit in one list, or start from one of 21 ready-made trails, and ask Citius to plan the journey.";

export const metadata: Metadata = {
  description,
  title,
  ...socialMetadata("sacred-bharat", { description, path: "/sacred-bharat/planner", title }),
};

export default function PlannerPage() {
  return <PlannerScreen />;
}
