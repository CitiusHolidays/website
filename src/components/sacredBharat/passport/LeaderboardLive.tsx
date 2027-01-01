"use client";

import { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { PRIVATE_FORM } from "@/lib/privateForm";
import { type ChosenNameProblem, checkChosenName } from "@/lib/sacredBharat/chosenName";
import { levelForPoints } from "@/lib/sacredBharat/scoring";
import { PLACES } from "./GameParts";
import { usePassport } from "./passport";
import styles from "./passport.module.css";
import { holdClient } from "./passportClient";
import { say } from "./said";
import { useSessionCheck } from "./sessionCheck";
import { SIGN_IN_AND_JOIN } from "./signIn";
import { counted, number } from "./words";

type Board = FunctionReturnType<typeof api.sacredBharat.getLeaderboardWithMe>;

const BOARD_SIZE = 100;
const PATIENCE_MS = 8000;

const NAME_PROBLEMS = {
  contact_details: "Leave out phone numbers, email addresses and links.",
  invalid_characters: "Use letters, numbers and simple marks only.",
  too_long: "Use 30 characters or fewer.",
  too_short: "Use at least two letters.",
} satisfies Record<ChosenNameProblem, string>;

/** The board as it is now, and again whenever anyone joins, leaves or marks a place. */
function useBoard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    const { client, letGo } = holdClient();
    const watch = client.watchQuery(api.sacredBharat.getLeaderboardWithMe, { limit: BOARD_SIZE });
    const read = () => {
      try {
        const next = watch.localQueryResult();
        if (next) {
          setBoard(next);
          setIsLate(false);
        }
      } catch {
        setIsLate(true);
      }
    };
    const stop = watch.onUpdate(read);
    const patience = setTimeout(() => setIsLate(true), PATIENCE_MS);
    read();
    return () => {
      clearTimeout(patience);
      stop();
      letGo();
    };
  }, []);
  return { board, isLate };
}

async function changeBoard(name: string | null) {
  const { client, letGo } = holdClient();
  try {
    if (name === null) {
      await client.mutation(api.sacredBharat.leaveLeaderboard, {});
    } else {
      await client.mutation(api.sacredBharat.joinLeaderboard, { name });
    }
    return true;
  } catch {
    return false;
  } finally {
    letGo();
  }
}

function NameForm({ current, onDone }: { current?: string; onDone?: () => void }) {
  const [name, setName] = useState(current ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const isSending = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSending.current) {
      return;
    }
    const checked = checkChosenName(name);
    if (checked.problem) {
      setProblem(NAME_PROBLEMS[checked.problem]);
      inputRef.current?.focus();
      return;
    }
    setProblem(null);
    isSending.current = true;
    const isSaved = await changeBoard(checked.name);
    isSending.current = false;
    if (isSaved) {
      say("You are on the leaderboard", `Others see you as ${checked.name}`);
      onDone?.();
    } else {
      setProblem("That was not saved. Please try again.");
    }
  };
  return (
    <form {...PRIVATE_FORM} noValidate onSubmit={submit}>
      <label>
        Name others will see
        <input
          aria-describedby={problem ? problemId : undefined}
          aria-invalid={problem !== null}
          autoComplete="nickname"
          enterKeyHint="done"
          name="leaderboardName"
          onChange={(event) => setName(event.target.value)}
          ref={inputRef}
          value={name}
        />
      </label>
      <button className={`${styles.solid} ${styles.dark}`} type="submit">
        {current ? "Save name" : "Join"}
      </button>
      {problem ? (
        <p className={styles.problem} id={problemId}>
          {problem}
        </p>
      ) : null}
    </form>
  );
}

function Joining({
  isAccount,
  isSignedIn,
  me,
}: {
  isAccount: boolean;
  isSignedIn: boolean;
  me: Board["myRank"];
}) {
  const [isRenaming, setIsRenaming] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const leave = async () => {
    const hasLeft = await changeBoard(null);
    setHasFailed(!hasLeft);
    if (hasLeft) {
      setIsRenaming(false);
      say("You left the leaderboard", "Your passport stays as it is");
    }
  };
  if (!isSignedIn) {
    return (
      <div className={styles.join}>
        <h2>Add your name</h2>
        <p>
          Sign in and choose a name to join. Others see that name, your points and how many places
          you have been to, never which ones. You can leave at any time.
        </p>
        <Link className={`${styles.solid} ${styles.dark}`} href={SIGN_IN_AND_JOIN}>
          Sign in to join
        </Link>
      </div>
    );
  }
  if (!me) {
    return (
      <div className={styles.join}>
        <h2>Add your name</h2>
        <p>
          Others see the name you choose, your points and how many places you have been to, never
          which ones. Leaving removes you at once.
        </p>
        {isAccount ? <NameForm /> : <p>Opening your account…</p>}
      </div>
    );
  }
  return (
    <div className={styles.join}>
      <h2>
        {me.rank
          ? `${me.displayName}, you are number ${number(me.rank)}`
          : `${me.displayName}, you have joined`}
      </h2>
      <p>
        {me.rank
          ? `${number(me.score)} points from ${counted(me.templeCount, "place")}.`
          : "Mark a place you have been to and you appear here."}
      </p>
      {isRenaming ? (
        <NameForm current={me.displayName} onDone={() => setIsRenaming(false)} />
      ) : null}
      <div className={styles.again}>
        {isRenaming ? null : (
          <button className={styles.quiet} onClick={() => setIsRenaming(true)} type="button">
            Change name
          </button>
        )}
        <button className={styles.quiet} onClick={leave} type="button">
          Leave the leaderboard
        </button>
      </div>
      {hasFailed ? (
        <p role="alert">You are still on the leaderboard. That did not go through, try again.</p>
      ) : null}
    </div>
  );
}

export default function LeaderboardLive() {
  const { hasFailed, userId } = useSessionCheck();
  const { isAccount } = usePassport();
  // After a failed check the page keeps trying, instead of asking a member to sign in.
  const isSignedIn = Boolean(userId) || hasFailed;
  const { board, isLate } = useBoard();
  return (
    <>
      <Joining isAccount={isAccount} isSignedIn={isSignedIn} me={board?.myRank ?? null} />
      <div>
        {!board && isLate ? (
          <div className={styles.empty} role="alert">
            <h3>We cannot reach the leaderboard</h3>
            <p>Check your connection. It opens by itself when the line is back.</p>
          </div>
        ) : null}
        {board || isLate ? null : <p className={styles.muted}>Opening the leaderboard…</p>}
        {board?.entries.length === 0 ? (
          <div className={styles.empty}>
            <h3>Nobody has joined yet</h3>
            <p>
              The first name here could be yours.{" "}
              <Link className={styles.dateLink} href={PLACES}>
                Mark the places you have been to
              </Link>
            </p>
          </div>
        ) : null}
        <ol className={styles.ranks}>
          {board?.entries.map(({ displayName, isCurrentUser, rank, score, templeCount }) => (
            <li className={isCurrentUser ? styles.me : undefined} key={rank}>
              <b>{number(rank)}</b>
              <div>
                <strong>
                  {displayName}
                  {isCurrentUser ? " (you)" : ""}
                </strong>
                <span>{`${levelForPoints(score).level.name}, ${counted(templeCount, "place")}`}</span>
              </div>
              <em>{number(score)}</em>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
