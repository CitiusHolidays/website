"use client";

import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useLayoutEffect } from "react";
import { useSession } from "@/lib/auth-client";
import { closeStage } from "../map/stage";
import { START } from "./GameParts";
import { Icon } from "./icons";
import { passport, usePassport } from "./passport";
import styles from "./passport.module.css";
import { unsay, useSaid } from "./said";
import { noticeText } from "./words";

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
  const pathname = usePathname();
  const { data: session, isPending } = useSession();
  const userId = session?.user?.id;
  const hasMenu = pathname !== START;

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
    let detach: (() => void) | null = null;
    let hasLeft = false;
    const attach = async () => {
      const { attachAccount } = await import("./passportAccount");
      if (!hasLeft) {
        detach = attachAccount(passport);
      }
    };
    attach().catch(passport.accountUnreachable);
    return () => {
      hasLeft = true;
      detach?.();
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

  // The site's footer and chat button make room for the game's menu at the bottom of a phone.
  useLayoutEffect(() => {
    if (!hasMenu) {
      return;
    }
    document.body.dataset.passportMenu = "";
    return () => {
      delete document.body.dataset.passportMenu;
    };
  }, [hasMenu]);

  return (
    <div className={styles.game}>
      {children}
      <Notice />
      <Voice />
    </div>
  );
}
