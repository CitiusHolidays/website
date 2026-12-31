"use client";

import dynamic from "next/dynamic";
import { LEADERBOARD, ScreenBand } from "./GameParts";
import styles from "./passport.module.css";

// The board is live, and only this screen needs the line to the server for a guest.
const LeaderboardLive = dynamic(() => import("./LeaderboardLive"), {
  loading: () => <p className={styles.muted}>Opening the leaderboard…</p>,
  ssr: false,
});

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
          <LeaderboardLive />
        </div>
      </section>
    </>
  );
}
