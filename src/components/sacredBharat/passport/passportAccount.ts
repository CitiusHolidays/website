import { api } from "@convex/_generated/api";
import type { ConvexReactClient } from "convex/react";
import { holdClient } from "./passportClient";
import type { PassportAccount, PassportStore } from "./passportStore";
import type { WaitingChange } from "./waiting";

/** How long the account may take to open before the page says so. */
const PATIENCE_MS = 8000;
/** How long "Start again" may take. After that it must not happen any more. */
const CLEAR_WITHIN_MS = 5000;

async function send(client: ConvexReactClient, change: WaitingChange) {
  const { id, seen } = change;
  switch (change.kind) {
    case "clear":
      await client.mutation(api.sacredBharat.clearMyPassport, { seen });
      return;
    case "mark": {
      const { templeId, visitedOn } = change;
      await client.mutation(api.sacredBharat.markTempleVisited, {
        change: id,
        seen,
        templeId,
        visitedOn,
      });
      return;
    }
    case "merge":
      await client.mutation(api.sacredBharat.mergeGuestProgress, {
        change: id,
        seen,
        ...change.draft,
      });
      return;
    case "plan": {
      const { item, planned } = change;
      await client.mutation(api.sacredBharat.toggleWishlistItem, {
        change: id,
        ...item,
        planned,
        seen,
      });
      return;
    }
    default:
      await client.mutation(api.sacredBharat.unmarkTempleVisited, {
        seen,
        templeId: change.templeId,
      });
  }
}

/** Attaches the signed-in person's account to the passport, and keeps the two in step. */
export function attachAccount(store: PassportStore) {
  let patience: ReturnType<typeof setTimeout> | null = null;
  const stopWaiting = () => {
    if (patience) {
      clearTimeout(patience);
      patience = null;
    }
  };
  const line = holdClient((isSignedIn) => {
    if (!isSignedIn) {
      stopWaiting();
      store.accountLeft();
      store.accountUnreachable();
    }
  });
  patience = setTimeout(store.accountUnreachable, PATIENCE_MS);
  let stopWatching: () => void = () => undefined;
  let hasLeft = false;

  const open = (client: ConvexReactClient): PassportAccount => {
    /** A cleared passport cannot be brought back, so this never waits for a better connection. */
    const clearNow = async (change: WaitingChange) => {
      if (!client.connectionState().isWebSocketConnected) {
        throw new Error("NO_CONNECTION");
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tooLate = new Promise<never>((_, giveUp) => {
        timer = setTimeout(() => {
          giveUp(new Error("NO_ANSWER"));
          // The old line would still deliver it later. The new one sends only what else waits.
          setTimeout(() => {
            if (!hasLeft) {
              stopWatching();
              store.accountReplaced(open(line.renew()));
            }
          });
        }, CLEAR_WITHIN_MS);
      });
      try {
        await Promise.race([send(client, change), tooLate]);
      } finally {
        clearTimeout(timer);
      }
    };
    const account: PassportAccount = {
      save: (change) => (change.kind === "clear" ? clearNow(change) : send(client, change)),
    };

    const watch = client.watchQuery(api.sacredBharat.getMyProgress, {});
    const read = () => {
      try {
        const saved = watch.localQueryResult();
        if (saved) {
          stopWaiting();
          store.accountArrived(account, {
            version: saved.version,
            visits: saved.visits
              .map(({ templeId, visitedOn }) =>
                visitedOn ? { templeId, visitedOn } : { templeId }
              )
              .reverse(),
            wishlist: saved.wishlist.map(({ itemId, itemType }) => ({ itemId, itemType })),
          });
        }
      } catch {
        store.accountUnreachable();
      }
    };
    stopWatching = watch.onUpdate(read);
    read();
    return account;
  };
  open(line.client);

  return () => {
    hasLeft = true;
    stopWaiting();
    stopWatching();
    store.accountLeft();
    line.letGo();
  };
}
