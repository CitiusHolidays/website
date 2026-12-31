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

const RETRY_MS = 3000;

/** For a line that is opened again: a lost connection does not mean that somebody signed out. */
function patientToken(isOver: () => boolean) {
  return async () => {
    while (!isOver()) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: each try follows the one that failed.
        const { data, error } = await authClient.convex.token();
        if (data?.token || error?.status === 401) {
          return data?.token ?? null;
        }
      } catch {
        // No connection yet.
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
    return null;
  };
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
  let open = client ?? new ConvexReactClient(url);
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
          client?.close();
          client = null;
        }
      }, CLOSE_AFTER_MS);
    },
    /** Drops the line with everything still on its way, and opens a new one. */
    renew() {
      open.close();
      const renewed = new ConvexReactClient(url);
      client = renewed;
      open = renewed;
      if (onSignedIn) {
        renewed.setAuth(
          patientToken(() => client !== renewed),
          onSignedIn
        );
      }
      return renewed;
    },
  };
}
