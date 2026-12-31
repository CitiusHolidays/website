import { ConvexReactClient } from "convex/react";
import { authClient } from "@/lib/auth-client";

/*
 * The game's own line to the server. The public pages do not load the Convex client, so this file
 * is only ever imported when it is needed: by a signed-in player, or on the leaderboard.
 */

const CLOSE_AFTER_MS = 2000;

let client: ConvexReactClient | null = null;
let holders = 0;
let closing: ReturnType<typeof setTimeout> | null = null;

async function fetchToken() {
  try {
    const { data } = await authClient.convex.token();
    return data?.token ?? null;
  } catch {
    return null;
  }
}

/** Opens the line, or joins it when it is open. The last one to let go closes it. */
export function holdClient(onSignedIn?: (isSignedIn: boolean) => void) {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) {
    throw new Error("NEXT_PUBLIC_CONVEX_URL is not set");
  }
  if (closing) {
    clearTimeout(closing);
    closing = null;
  }
  const open = client ?? new ConvexReactClient(url);
  client = open;
  holders += 1;
  if (onSignedIn) {
    open.setAuth(fetchToken, onSignedIn);
  }
  return {
    client: open,
    letGo() {
      holders -= 1;
      if (onSignedIn) {
        open.clearAuth();
      }
      closing = setTimeout(() => {
        if (holders === 0) {
          client = null;
          open.close();
        }
      }, CLOSE_AFTER_MS);
    },
  };
}
