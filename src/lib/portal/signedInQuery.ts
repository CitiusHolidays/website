import { type OptionalRestArgsOrSkip, useConvexAuth } from "convex/react";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { useState } from "react";
import { useTrackedQuery } from "./trackedConvexSubscriptions";

/**
 * A live read that asks only while the person is signed in. When the sign-in ends under an open page,
 * the last answer stays: a refused read would put the error screen over the page and over its own
 * line that says so (`PortalSignInLost`).
 */
export function useSignedInQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip"
): FunctionReturnType<Query> | undefined {
  const { isAuthenticated } = useConvexAuth();
  // SAFETY: a query's own arguments, or "skip", are what its rest arguments hold.
  const asked = [isAuthenticated ? args : "skip"] as OptionalRestArgsOrSkip<Query>;
  const answer = useTrackedQuery(query, ...asked);
  const [last, setLast] = useState(answer);
  if (isAuthenticated && answer !== last) {
    setLast(answer);
  }
  return isAuthenticated ? answer : last;
}
