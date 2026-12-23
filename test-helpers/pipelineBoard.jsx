import { ConvexProvider } from "convex/react";
import { getFunctionName } from "convex/server";
import { act } from "react";

/** One column's feed with nothing more to load, unless `more` says otherwise. */
export const pipelineFeed = (rows = [], more = {}) => ({
  awaiting: false,
  canLoadMore: false,
  isLoadingMore: false,
  loadMore: () => undefined,
  rows,
  updating: false,
  ...more,
});

/** Board data as if every column had loaded the given rows of its own stage. */
export function pipelineBoardData({ mode = "sales", model, more, rows, scope = "test" }) {
  const feeds = Object.fromEntries(
    model.pipelineStages(mode).map((stage) => [
      stage,
      pipelineFeed(
        rows.filter((row) => model.pipelineStageOf(mode, row) === stage),
        more
      ),
    ])
  );
  return { feeds, rows, scope };
}

/** Stands in for the Convex client: records what is watched, and lets a test send answers. */
export function createFakeConvex() {
  const watches = new Map();
  const watch = (reference, args) => {
    const key = `${getFunctionName(reference)} ${JSON.stringify(args)}`;
    if (!watches.has(key)) {
      watches.set(key, { listeners: new Set(), value: undefined });
    }
    return watches.get(key);
  };
  const client = {
    watchQuery: (reference, args) => {
      const entry = watch(reference, args);
      return {
        journal: () => undefined,
        localQueryResult: () => entry.value,
        onUpdate: (listener) => {
          entry.listeners.add(listener);
          return () => {
            entry.listeners.delete(listener);
            if (entry.listeners.size === 0) {
              // The client forgets a query nobody watches; asking again starts afresh.
              entry.value = undefined;
            }
          };
        },
      };
    },
  };
  return {
    answer: (reference, args, value) =>
      act(async () => {
        const entry = watch(reference, args);
        entry.value = value;
        for (const listener of entry.listeners) {
          listener();
        }
        await Promise.resolve();
      }),
    Provider: ({ children }) => <ConvexProvider client={client}>{children}</ConvexProvider>,
    watched: () =>
      Array.from(watches).flatMap(([key, { listeners }]) => (listeners.size > 0 ? [key] : [])),
  };
}
