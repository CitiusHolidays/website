import { useQueries } from "convex/react";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { useSubscriptionRegistration } from "./trackedConvexSubscriptions";

interface OptionalRead<Query extends FunctionReference<"query">> {
  args: FunctionArgs<Query>;
  query: Query;
  requests: { answer: { args: FunctionArgs<Query>; query: Query } };
}

interface OptionalAnswer<Query extends FunctionReference<"query">> {
  data: FunctionReturnType<Query> | undefined;
  failed: boolean;
}

const NOTHING = {};

/** Make it once, outside a component: another object would subscribe again on every draw. */
export function optionalRead<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query>
): OptionalRead<Query> {
  return { args, query, requests: { answer: { args, query } } };
}

/**
 * A live read that the page can do without. `useQuery` throws a failed read into the page, which puts
 * the error screen over it; here the answer is only missing, and comes back when the read does.
 */
export function useOptionalRead<Query extends FunctionReference<"query">>(
  read: OptionalRead<Query>,
  enabled: boolean
): OptionalAnswer<Query> {
  useSubscriptionRegistration(read.query, enabled ? read.args : "skip");
  const { answer } = useQueries(enabled ? read.requests : NOTHING);
  const failed = answer instanceof Error;
  return { data: failed ? undefined : answer, failed };
}
