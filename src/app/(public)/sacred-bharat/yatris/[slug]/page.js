import { redirect } from "next/navigation";

// Public passports of the first tracker. The leaderboard is where players show themselves now.
export default function YatriPage() {
  redirect("/sacred-bharat/leaderboard");
}
