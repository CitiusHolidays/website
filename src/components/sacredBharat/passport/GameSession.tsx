"use client";

import { type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { closeStage } from "../map/stage";
import { Icon } from "./icons";
import { passport, usePassport } from "./passport";
import styles from "./passport.module.css";
import { unsay, useSaid } from "./said";
import { useSessionCheck } from "./sessionCheck";
import { noticeText } from "./words";

/** The Convex client comes with it, so it loads only for someone who is signed in. */
const loadAccount = () => import("./passportAccount");

/** Notices that say all is well go away by themselves. The others wait to be read. */
const GOOD_NEWS_MS = 6000;

function Notice() {
  const { notice } = usePassport();
  const messageRef = useRef<HTMLDivElement>(null);
  // The message stays until it is closed, so the site's footer makes room under its last line for it.
  useLayoutEffect(() => {
    const message = messageRef.current;
    if (!(notice && message)) {
      return;
    }
    const { body } = document;
    const makeRoom = () =>
      body.style.setProperty(
        "--passport-notice-room",
        `${Math.ceil(window.innerHeight - message.getBoundingClientRect().top)}px`
      );
    makeRoom();
    body.setAttribute("data-passport-notice", "");
    window.addEventListener("resize", makeRoom);
    return () => {
      window.removeEventListener("resize", makeRoom);
      body.removeAttribute("data-passport-notice");
      body.style.removeProperty("--passport-notice-room");
    };
  }, [notice]);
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
        <div className={styles.notice} ref={messageRef}>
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
  const { hasFailed, isPending, refetch, userId } = useSessionCheck();

  const followOtherTab = useEffectEvent(({ newValue }: StorageEvent) => {
    if (newValue === null && passport.snapshot().isGuest) {
      // A guest's passport leaves the browser when they sign in, perhaps in that other tab.
      passport.sessionChanged({ isKnown: false });
      refetch();
    }
    passport.shelfChanged();
  });

  useLayoutEffect(() => {
    passport.shelfChanged();
    const onStorage = (event: StorageEvent) => followOtherTab(event);
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    passport.sessionChanged({ isKnown: !(isPending || hasFailed), owner: userId });
    if (hasFailed) {
      passport.sessionFailed();
    }
  }, [hasFailed, isPending, userId]);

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
