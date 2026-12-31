import { redirect } from "next/navigation";

// Private groups of the first tracker have no page any more.
export default function GroupPage() {
  redirect("/sacred-bharat");
}
