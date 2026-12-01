"use client";

import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import { ConvexReactClient } from "convex/react";
import { authClient } from "@/lib/auth-client";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL);

/**
 * @param {{ children: import("react").ReactNode, initialToken?: string | null }} props
 */
export function ConvexClientProvider({ children, initialToken }) {
  return (
    <ConvexBetterAuthProvider authClient={authClient} client={convex} initialToken={initialToken}>
      {children}
    </ConvexBetterAuthProvider>
  );
}
