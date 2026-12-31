import { redirect } from "next/navigation";

// The first quiz lived here. Its share links still open the game that replaced it.
export default function FirstEditionPage() {
  redirect("/sacred-bharat");
}
