import type { Metadata } from "next";
import LeaderboardScreen from "@/components/sacredBharat/passport/LeaderboardScreen";
import { socialMetadata } from "@/data/socialCards";

const title = "Sacred places leaderboard";
const description =
  "See how many of India’s sacred places others have been to. Joining is up to you, under a name you choose.";

export const metadata: Metadata = {
  description,
  title,
  ...socialMetadata("sacred-bharat", { description, path: "/sacred-bharat/leaderboard", title }),
};

export default function LeaderboardPage() {
  return <LeaderboardScreen />;
}
