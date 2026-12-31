import { api } from "@convex/_generated/api";
import type { ConvexReactClient } from "convex/react";
import { holdClient } from "./passportClient";
import type { PassportAccount, PassportStore } from "./passportStore";
import { startAgain } from "./startAgain";
import type { WaitingChange } from "./waiting";

/** How long the account may take to open before the page says so. */
const PATIENCE_MS = 8000;

async function send(client: ConvexReactClient, change: WaitingChange) {
  const { id, seen } = change;
  switch (change.kind) {
    case "clear":
      await startAgain({
        async clear(until) {
          await client.mutation(api.sacredBharat.clearMyPassport, { seen, until });
        },
        isOpen: client.connectionState().isWebSocketConnected,
        readTime: () => client.mutation(api.sacredBharat.readServerTime, {}),
      });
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
  const { client, letGo } = holdClient((isSignedIn) => {
    if (!isSignedIn) {
      stopWaiting();
      store.accountLeft();
      store.accountUnreachable();
    }
  });
  patience = setTimeout(store.accountUnreachable, PATIENCE_MS);

  const account: PassportAccount = { save: (change) => send(client, change) };

  const watch = client.watchQuery(api.sacredBharat.getMyProgress, {});
  const read = () => {
    try {
      const saved = watch.localQueryResult();
      if (saved) {
        stopWaiting();
        store.accountArrived(account, {
          tripMonths: new Map(
            saved.visits.flatMap(({ isTripDate, templeId, visitedOn }) =>
              isTripDate && visitedOn ? [[templeId, visitedOn] as const] : []
            )
          ),
          version: saved.version,
          visits: saved.visits
            .map(({ isTripDate, templeId, visitedOn }) =>
              visitedOn && !isTripDate ? { templeId, visitedOn } : { templeId }
            )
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
