"use client";

import { type ConvexReactClient, useConvex } from "convex/react";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
  makeFunctionReference,
} from "convex/server";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useSubscriptionRegistration } from "@/lib/portal/trackedConvexSubscriptions";

const FAILED = Symbol("failed");
const notAskedYet = () => undefined;
const CLOSED = { current: notAskedYet, subscribe: () => notAskedYet };

export interface HomeRead<Data> {
  /** Undefined while it is asked, and when it failed. */
  data: Data | undefined;
  /** Only there when the read failed. Asks the server again. */
  retry?: () => void;
}

/**
 * One subscription. After a failure the client still holds the old error until the server answers
 * again, so a new attempt (`again`) waits for that answer. Data on screen outlives a later failure.
 */
function openRead<Query extends FunctionReference<"query">>(
  convex: ConvexReactClient,
  name: string,
  args: FunctionArgs<Query>,
  again: boolean
) {
  const watch = convex.watchQuery(makeFunctionReference<"query">(name), args);
  let answer: FunctionReturnType<Query> | typeof FAILED | undefined;
  const update = () => {
    try {
      answer = watch.localQueryResult();
    } catch {
      answer ??= FAILED;
    }
  };
  if (!again) {
    update();
  }
  return {
    current: () => answer,
    subscribe: (notify: () => void) => {
      if (!again) {
        update();
      }
      return watch.onUpdate(() => {
        update();
        notify();
      });
    },
  };
}

const waiting = () => notAskedYet;

/**
 * A live read whose failure is a value, so only the blocks it feeds say so. It asks the server only
 * while `signedIn`: a page left open after the sign-in ended keeps its last answer and asks nothing.
 */
export function useHomeRead<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
  signedIn: boolean
): HomeRead<FunctionReturnType<Query>> {
  const convex = useConvex();
  useSubscriptionRegistration(query, signedIn ? args : "skip");
  // `api` makes a new reference at every use, so the name tells whether it is the same read.
  const name = getFunctionName(query);
  const key = args === "skip" ? null : JSON.stringify(args);
  const [asked, setAsked] = useState({ attempt: 0, key });
  const attempt = asked.key === key ? asked.attempt : 0;
  const read = useMemo(
    () => (key === null ? CLOSED : openRead<Query>(convex, name, JSON.parse(key), attempt > 0)),
    [attempt, convex, key, name]
  );
  const answer = useSyncExternalStore(
    signedIn ? read.subscribe : waiting,
    read.current,
    notAskedYet
  );
  return answer === FAILED
    ? { data: undefined, retry: () => setAsked({ attempt: attempt + 1, key }) }
    : { data: answer };
}
