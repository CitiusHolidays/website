"use client";

import type { api } from "@convex/_generated/api";
import { type ConvexReactClient, useConvex, type Watch } from "convex/react";
import { type FunctionReturnType, getFunctionName, makeFunctionReference } from "convex/server";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useSubscriptionRegistration } from "@/lib/portal/trackedConvexSubscriptions";

type PaymentQuery = typeof api.crm.paymentReview.list | typeof api.crm.paymentReview.waiting;
type Cursor = FunctionReturnType<PaymentQuery>["next"];

/** Each page looks at about 100 records. More than this waits for the server's job to catch up. */
const MAX_PAGES = 20;

/** `done` only when the server said that nothing is left to look at. */
export type LookState = "done" | "failed" | "looking" | "stopped";

interface Look<Page> {
  /** While something new is asked for, the last whole answer. */
  pages: Page[];
  state: LookState;
}

interface OpenPage<Page> {
  isNew: boolean;
  key: string;
  stop: () => void;
  watch: Watch<Page>;
}

const FAILED = Symbol("failed");

/**
 * Live subscriptions to page after page. Each page says where the next one starts, so when one
 * changes, those after it are asked for again. `again` is a new try after a failure: the client
 * holds the old error until the server answers, so that error is not taken for the answer.
 */
function openPages<Page extends { next: Cursor }>(
  convex: ConvexReactClient,
  name: string,
  again: boolean
) {
  let open: OpenPage<Page>[] = [];
  let whole: Page[] = [];
  let look: Look<Page> = { pages: [], state: "looking" };
  let notify: () => void = () => undefined;

  const closeFrom = (index: number) => {
    for (const { stop } of open.slice(index)) {
      stop();
    }
    open = open.slice(0, index);
  };
  const openPage = (cursor: Cursor, key: string) => {
    const watch: Watch<Page> = convex.watchQuery(makeFunctionReference<"query">(name), { cursor });
    const page: OpenPage<Page> = { isNew: again, key, stop: () => undefined, watch };
    page.stop = watch.onUpdate(() => {
      page.isNew = false;
      follow();
      notify();
    });
    return page;
  };
  const answerOf = ({ isNew, watch }: OpenPage<Page>) => {
    if (isNew) {
      return;
    }
    try {
      return watch.localQueryResult();
    } catch {
      return FAILED;
    }
  };
  const settle = (pages: Page[], state: LookState) => {
    if (state === "done") {
      whole = pages;
    }
    look = { pages: whole.length > pages.length ? whole : pages, state };
  };
  function follow() {
    const pages: Page[] = [];
    let cursor: Cursor = null;
    for (let index = 0; index < MAX_PAGES; index += 1) {
      const key = JSON.stringify(cursor);
      if (open[index]?.key !== key) {
        closeFrom(index);
        open.push(openPage(cursor, key));
      }
      const answer = answerOf(open[index]);
      if (answer === FAILED || answer === undefined) {
        settle(pages, answer === FAILED ? "failed" : "looking");
        return;
      }
      pages.push(answer);
      cursor = answer.next;
      if (cursor === null) {
        closeFrom(index + 1);
        settle(pages, "done");
        return;
      }
    }
    settle(pages, "stopped");
  }
  return {
    current: () => look,
    subscribe: (onChange: () => void) => {
      notify = onChange;
      follow();
      return () => closeFrom(0);
    },
  };
}

const NOT_ASKED: Look<never> = { pages: [], state: "looking" };
const notAsked = () => NOT_ASKED;
const CLOSED = { current: notAsked, subscribe: () => () => undefined };

/**
 * Reads page after page, live, until the server says that there is nothing left. It asks only while
 * `signedIn`: a page left open after the sign-in ended keeps its last answer.
 */
export function usePaymentPages<Query extends PaymentQuery>(
  query: Query,
  asked: boolean,
  signedIn: boolean
) {
  const convex = useConvex();
  useSubscriptionRegistration(query, asked && signedIn ? { cursor: null } : "skip");
  const [attempt, setAttempt] = useState(0);
  // `api` makes a new reference at every use, so the name tells whether it is the same read.
  const name = getFunctionName(query);
  const pages = useMemo(
    () => (asked ? openPages<FunctionReturnType<Query>>(convex, name, attempt > 0) : CLOSED),
    [asked, attempt, convex, name]
  );
  const look = useSyncExternalStore(
    signedIn ? pages.subscribe : CLOSED.subscribe,
    pages.current,
    notAsked
  );
  /** Asks the server again after a failure. */
  const retry = () => setAttempt((count) => count + 1);
  return { ...look, retry };
}
