"use client";

import { useLatePart } from "@/lib/useLatePart";
import { LEADERBOARD, ScreenBand } from "./GameParts";
import styles from "./passport.module.css";

// The board is live, and only this screen needs the line to the server for a guest.
const loadLeaderboard = () => import("./LeaderboardLive").then((module) => module.default);

function Leaderboard() {
  const {
    hasFailed,
    part: LeaderboardLive,
    retry,
  } = useLatePart("the leaderboard", loadLeaderboard);
  if (LeaderboardLive) {
    return <LeaderboardLive />;
  }
  return hasFailed ? (
    <div className={styles.empty} role="alert">
      <h3>We cannot reach the leaderboard</h3>
      <p>Check your connection.</p>
      <div className={styles.again}>
        <button className={`${styles.solid} ${styles.dark}`} onClick={retry} type="button">
          Try again
        </button>
      </div>
    </div>
  ) : (
    <p className={styles.muted}>Opening the leaderboard…</p>
  );
}

export default function LeaderboardScreen() {
  return (
    <>
      <ScreenBand
        current={LEADERBOARD}
        text="See how far others have travelled. Only the name they chose, points and number of places are shown."
        title="Leaderboard"
      />
      <section className={styles.light}>
        <div className={`${styles.inner} ${styles.board}`}>
          <Leaderboard />
        </div>
      </section>
    </>
  );
}
