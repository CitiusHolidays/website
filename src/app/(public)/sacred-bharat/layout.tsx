import type { Viewport } from "next";
import type { ReactNode } from "react";
import GameSession from "@/components/sacredBharat/passport/GameSession";

// The menu at the bottom of a phone keeps clear of the home indicator, which needs the whole screen.
export const viewport: Viewport = { viewportFit: "cover" };

export default function SacredBharatLayout({ children }: { children: ReactNode }) {
  return <GameSession>{children}</GameSession>;
}
