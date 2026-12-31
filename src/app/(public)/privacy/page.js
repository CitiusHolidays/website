import { redirect } from "next/navigation";
import { POLICY_VIEW_HREFS } from "../policies/policyView";

export const metadata = {
  description: "Privacy Policy for Citius Holidays.",
  title: "Privacy Policy",
};

export default function PrivacyPage() {
  redirect(POLICY_VIEW_HREFS.privacy);
}
