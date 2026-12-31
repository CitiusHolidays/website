import { api } from "@convex/_generated/api";
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { plannedKey } from "@/lib/sacredBharat/passportDraft";
import { holdClient } from "./passportClient";
import type { PassportAccount, PassportStore } from "./passportStore";

type SavedPassport = NonNullable<FunctionReturnType<typeof api.sacredBharat.getMyProgress>>;

/** How long the account may take to open before the page says so. */
const PATIENCE_MS = 8000;

/** Shows a change before the server answers. Convex takes it back by itself if the server refuses. */
const showAtOnce =
  (change: (saved: SavedPassport) => Partial<SavedPassport>) => (store: OptimisticLocalStore) => {
    const current = store.getQuery(api.sacredBharat.getMyProgress, {});
    if (current) {
      store.setQuery(api.sacredBharat.getMyProgress, {}, { ...current, ...change(current) });
    }
  };

/** Newest first, as the server gives them. */
function withVisit(
  { visits }: SavedPassport,
  templeId: string,
  visitedOn: string | null | undefined
) {
  const known = visits.find((entry) => entry.templeId === templeId);
  if (known) {
    const next = { ...known, visitedOn: visitedOn === undefined ? known.visitedOn : visitedOn };
    return visits.map((entry) => (entry === known ? next : entry));
  }
  const visit: SavedPassport["visits"][number] = {
    note: null,
    source: "self",
    templeId,
    visitedAt: Date.now(),
    visitedOn: visitedOn ?? null,
  };
  return [visit, ...visits];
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

  const account: PassportAccount = {
    async clear() {
      await client.mutation(
        api.sacredBharat.clearMyPassport,
        {},
        { optimisticUpdate: showAtOnce(() => ({ visits: [], wishlist: [] })) }
      );
    },
    async mark(templeId, visitedOn) {
      await client.mutation(
        api.sacredBharat.markTempleVisited,
        { templeId, visitedOn },
        {
          optimisticUpdate: showAtOnce((saved) => ({
            visits: withVisit(saved, templeId, visitedOn),
          })),
        }
      );
    },
    async merge({ visits, wishlist }) {
      await client.mutation(api.sacredBharat.mergeGuestProgress, { visits, wishlist });
    },
    async plan(item, planned) {
      await client.mutation(
        api.sacredBharat.toggleWishlistItem,
        { ...item, planned },
        {
          optimisticUpdate: showAtOnce(({ wishlist }) => {
            const others = wishlist.filter((known) => plannedKey(known) !== plannedKey(item));
            const isKnown = others.length < wishlist.length;
            if (!planned) {
              return { wishlist: others };
            }
            return {
              wishlist: isKnown ? wishlist : [...wishlist, { ...item, createdAt: Date.now() }],
            };
          }),
        }
      );
    },
    async unmark(templeId) {
      await client.mutation(
        api.sacredBharat.unmarkTempleVisited,
        { templeId },
        {
          optimisticUpdate: showAtOnce(({ visits }) => ({
            visits: visits.filter((entry) => entry.templeId !== templeId),
          })),
        }
      );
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
