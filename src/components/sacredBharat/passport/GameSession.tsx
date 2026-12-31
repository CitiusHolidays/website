"use client";

import { type ReactNode, useEffect, useLayoutEffect } from "react";
import { useSession } from "@/lib/auth-client";
import { closeStage } from "../map/stage";
import { Icon } from "./icons";
import { passport, usePassport } from "./passport";
import styles from "./passport.module.css";
import { unsay, useSaid } from "./said";
import { noticeText } from "./words";

/** The Convex client comes with it, so it loads only for someone who is signed in. */
const loadAccount = () => import("./passportAccount");

/** Notices that say all is well go away by themselves. The others wait to be read. */
const GOOD_NEWS_MS = 6000;

function Notice() {
  const { notice } = usePassport();
  const isGood = notice?.kind === "merged";
  useEffect(() => {
    if (!isGood) {
      return;
    }
    const timer = setTimeout(passport.dismissNotice, GOOD_NEWS_MS);
    return () => clearTimeout(timer);
  }, [isGood]);
  return (
    <div role="status">
      {notice ? (
        <div className={styles.notice}>
          <p>{noticeText(notice)}</p>
          {notice.kind === "merge-failed" ? (
            <button className={styles.solid} onClick={passport.retryMerge} type="button">
              Try again
            </button>
          ) : null}
          <button
            aria-label="Close message"
            className={styles.close}
            onClick={passport.dismissNotice}
            type="button"
          >
            <Icon name="close" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** The one place the game speaks to a screen reader. A new turn is a new message. */
function Voice() {
  const said = useSaid();
  return (
    <p aria-atomic="true" aria-live="polite" className="sr-only">
      {said ? <span key={said.turn}>{`${said.title}. ${said.detail}.`}</span> : null}
    </p>
  );
}

/** Opens the passport of this browser, and attaches the account of someone who is signed in. */
export default function GameSession({ children }: { children: ReactNode }) {
  const { data: session, isPending } = useSession();
  const userId = session?.user?.id;

  useLayoutEffect(() => {
    passport.shelfChanged();
    const onStorage = () => passport.shelfChanged();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    passport.sessionChanged({ isKnown: !isPending, isSignedIn: Boolean(userId) });
  }, [isPending, userId]);

  useEffect(() => {
    if (!userId) {
      return;
    }
    let hasLeft = false;
    const attached = loadAccount().then(({ attachAccount }) =>
      hasLeft ? null : attachAccount(passport)
    );
    attached.catch(passport.accountUnreachable);
    return () => {
      hasLeft = true;
      attached.then((detach) => detach?.()).catch(() => undefined);
    };
  }, [userId]);

  // Leaving the game gives the graphics card everything back.
  useEffect(
    () => () => {
      closeStage();
      unsay();
    },
    []
  );

  return (
    <div className={styles.game}>
      {children}
      <Notice />
      <Voice />
    </div>
  );
}
