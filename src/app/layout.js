import { Inter, Poppins } from "next/font/google";
import RuntimeInsights from "@/components/layout/RuntimeInsights";
import { socialMetadata } from "@/data/socialCards";
import { HOLD_UNANSWERED_FORMS } from "@/lib/privateForm";

import "./globals.css";

const inter = Inter({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-inter",
});
const poppins = Poppins({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-poppins",
  weight: ["400", "500", "600", "700"],
});

const DESCRIPTION =
  "Citius Holidays plans MICE programmes, corporate travel, leisure trips, and pilgrimage routes across India and abroad.";

export const metadata = {
  description: DESCRIPTION,
  metadataBase: new URL("https://www.citiusholidays.com"),
  title: {
    default: "Citius Holidays — MICE, Corporate & Leisure Travel",
    template: "%s | Citius Holidays",
  },
  ...socialMetadata("home", {
    description: DESCRIPTION,
    title: "Citius Holidays — MICE, Corporate & Leisure Travel",
  }),
};

export default async function RootLayout({ children }) {
  return (
    <html className={poppins.variable} lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} bg-brand-light font-sans text-brand-dark`}>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a constant script with no input. */}
        <script dangerouslySetInnerHTML={{ __html: HOLD_UNANSWERED_FORMS }} />
        {/* Each route group mounts the Convex provider, so the portal can seed it with its token. */}
        {children}
        <RuntimeInsights />
      </body>
    </html>
  );
}
