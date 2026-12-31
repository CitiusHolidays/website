import { api } from "@convex/_generated/api";
import { holdClient } from "./passportClient";
import type { PassportAccount, PassportStore } from "./passportStore";

/** How long the account may take to open before the page says so. */
const PATIENCE_MS = 8000;

/** Attaches the signed-in person's account to the passport, and keeps the two in step. */
export function attachAccount(store: PassportStore) {
  let patience: ReturnType<typeof setTimeout> | null = null;
  const stopWaiting = () => {
    if (patience) {
      clearTimeout(patience);
      patience = null;
    }
  };
  const { client, letGo } = holdClient((isSignedIn) => {
    if (!isSignedIn) {
      stopWaiting();
      store.accountLeft();
      store.accountUnreachable();
    }
  });
  patience = setTimeout(store.accountUnreachable, PATIENCE_MS);

  const account: PassportAccount = {
    async clear() {
      await client.mutation(api.sacredBharat.clearMyPassport, {});
    },
    async mark(templeId, visitedOn) {
      await client.mutation(api.sacredBharat.markTempleVisited, { templeId, visitedOn });
    },
    async merge({ visits, wishlist }) {
      await client.mutation(api.sacredBharat.mergeGuestProgress, { visits, wishlist });
    },
    async plan(item, planned) {
      await client.mutation(api.sacredBharat.toggleWishlistItem, { ...item, planned });
    },
    async unmark(templeId) {
      await client.mutation(api.sacredBharat.unmarkTempleVisited, { templeId });
    },
  };

  const watch = client.watchQuery(api.sacredBharat.getMyProgress, {});
  const read = () => {
    try {
      const saved = watch.localQueryResult();
      if (saved) {
        stopWaiting();
        store.accountArrived(account, {
          visits: saved.visits
            .map(({ templeId, visitedOn }) => (visitedOn ? { templeId, visitedOn } : { templeId }))
            .reverse(),
          wishlist: saved.wishlist.map(({ itemId, itemType }) => ({ itemId, itemType })),
        });
      }
    } catch {
      store.accountUnreachable();
    }
  };
  const stopWatching = watch.onUpdate(read);
  read();

  return () => {
    stopWaiting();
    stopWatching();
    store.accountLeft();
    letGo();
  };
}
