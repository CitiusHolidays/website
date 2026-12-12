import Home from "@/components/home/Home";
import { socialMetadata } from "@/data/socialCards";

const DESCRIPTION =
  "Holidays, corporate travel, conferences, incentive trips and pilgrimages, planned by Citius Holidays in Mumbai, Kolkata and Bangalore.";

export const generateMetadata = () => ({
  description: DESCRIPTION,
  title: "Citius | We Inspire to Travel",
  ...socialMetadata("home", {
    description: DESCRIPTION,
    title: "Citius Holidays | We Inspire to Travel",
  }),
});

export default function HomePage() {
  return <Home />;
}
