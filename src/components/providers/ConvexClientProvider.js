"use client";

import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import { ConvexReactClient } from "convex/react";
import { authClient } from "@/lib/auth-client";
import { patientToken } from "@/lib/patientToken";
import { speaksToOlderServers } from "@/lib/portal/olderServer";

const convex = speaksToOlderServers(new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL));

/** What the provider uses of the auth client, with a token that waits out a lost network. */
const convexAuthClient = {
  convex: { token: (options) => patientToken(() => authClient.convex.token(options)) },
  getSession: authClient.getSession,
  useSession: authClient.useSession,
};

/**
 * @param {{ children: import("react").ReactNode, initialToken?: string | null }} props
 */
export function ConvexClientProvider({ children, initialToken }) {
  return (
    <ConvexBetterAuthProvider
      authClient={convexAuthClient}
      client={convex}
      initialToken={initialToken}
    >
      {children}
    </ConvexBetterAuthProvider>
  );
}
