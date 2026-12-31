import { ConvexProviderWithAuth } from "convex/react";
import type { ReactNode } from "react";
import { frontTab } from "../app";

/** In place of the app's own provider in a flow: the live connection is the one held in memory. */
const signedIn = {
  fetchAccessToken: async () => "flow",
  isAuthenticated: true,
  isLoading: false,
};
const AUTH = { useAuth: () => signedIn };

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const { person } = frontTab();
  if (!person) {
    throw new Error("Nobody is signed in");
  }
  return (
    <ConvexProviderWithAuth client={person.backend.client} {...AUTH}>
      {children}
    </ConvexProviderWithAuth>
  );
}
