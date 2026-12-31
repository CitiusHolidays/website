"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { CIRCUITS } from "@/data/sacredBharat/circuits";
import { type SacredSite, SITES } from "@/data/sacredBharat/sites";
import { getSite } from "@/lib/sacredBharat/catalogue";
import { scorePassport } from "@/lib/sacredBharat/scoring";
import SacredMap from "../map/SacredMap";
import { addressOf } from "./filter";
import { GameMenu, GoArrow, PASSPORT, PLACES, PLANNER, ScreenTitle, START } from "./GameParts";
import { Icon } from "./icons";
import { setWish, startAgain } from "./moves";
import { PlaceRow } from "./PlaceRow";
import { usePassport } from "./passport";
import styles from "./passport.module.css";
import type { PassportSnapshot } from "./passportStore";
import {
  BADGE_BY_ID,
  COLLECTION_BY_ID,
  NO_FILTER,
  nextPlace,
  type PassportView,
  PLACE_COUNT,
  SITES_BY_CIRCUIT,
  SITES_BY_COLLECTION,
  viewOf,
} from "./places";
import { SmallMap } from "./SmallMap";
import { SIGN_IN_AND_KEEP } from "./signIn";
import { useMedia } from "./useMedia";
import { counted, countedInWords, howFar, inWords, number } from "./words";

const FIRST_COLLECTIONS = { desktop: 8, phone: 6 };
const FIRST_BADGES = 6;
const FIRST_CIRCUITS = 6;
const FIRST_VISITS = 12;
const NOBODY: ReadonlySet<string> = new Set();

type Score = ReturnType<typeof scorePassport>;

function Level({ score }: { score: Score }) {
  const { level, nextLevel, points } = score;
  return (
    <>
      <p className={styles.level}>
        <b>{level.name}</b>
        {`${number(points)} points`}
        {nextLevel
          ? `, ${number(nextLevel.minPoints - points)} more to reach ${nextLevel.name}`
          : null}
      </p>
      {nextLevel ? (
        <div aria-hidden="true" className={styles.bar}>
          <i style={{ width: `${Math.max(3, (points / nextLevel.minPoints) * 100)}%` }} />
        </div>
      ) : null}
    </>
  );
}

function NextPlace({ next, view }: { next: SacredSite | null; view: PassportView }) {
  const router = useRouter();
  const { lastVisited, visitedIds } = view;
  if (!next) {
    return (
      <div className={styles.next} data-map-avoid="">
        <h2>{visitedIds.size === PLACE_COUNT ? "Every lamp is lit" : "Your list has the rest"}</h2>
      </div>
    );
  }
  const plan = () => {
    if (!view.wishIds.has(next.id)) {
      setWish(next, true);
    }
    router.push(PLANNER);
  };
  return (
    <div className={styles.next} data-map-avoid="">
      <h2>
        Next, <mark>{next.name}</mark>
      </h2>
      {lastVisited ? <p>{howFar(lastVisited, next)}</p> : null}
      <div className={styles.actions}>
        <button className={styles.go} onClick={plan} type="button">
          Plan this trip
          <GoArrow />
        </button>
        <Link className={styles.textLink} href={PLACES}>
          Add more places
        </Link>
      </div>
    </div>
  );
}

function heroTitle({ isOpen, isUnreachable }: PassportSnapshot, placeCount: number) {
  if (placeCount > 0) {
    const left = number(PLACE_COUNT - placeCount);
    return `${countedInWords(placeCount, "lamp")} lit, ${left} to go`;
  }
  if (isOpen) {
    return "No lamp is lit yet";
  }
  return isUnreachable ? "Your passport is not open yet" : "Opening your passport";
}

function Hero({
  passport,
  score,
  view,
}: {
  passport: PassportSnapshot;
  score: Score;
  view: PassportView;
}) {
  const isPhone = useMedia("(width <= 900px)");
  const next = view.lastVisited ? nextPlace(view) : null;
  const mapState = useMemo(
    () => ({
      dimmed: NOBODY,
      labels: [...(next ? [next.id] : []), ...[...view.visitedIds].reverse()].slice(0, 16),
      lit: view.visitedIds,
      picked: null,
      planned: view.wishIds,
      route: next && view.lastVisited ? [view.lastVisited.id, next.id] : [],
    }),
    [next, view]
  );
  const isEmpty = passport.isOpen && score.placeCount === 0;
  return (
    <section
      className={`${styles.hero} ${score.placeCount === 0 ? styles.opening : ""}`}
      data-map-stage=""
    >
      <SacredMap isLive padding={isPhone ? 8 : 24} places={SITES} rise state={mapState} />
      <GameMenu current={PASSPORT} />
      <div className={`${styles.heroGrid} ${styles.withMenu}`}>
        <div
          className={`${styles.heroText} ${score.placeCount === 0 ? styles.alone : ""}`}
          data-map-avoid=""
        >
          <ScreenTitle>{heroTitle(passport, score.placeCount)}</ScreenTitle>
          {score.placeCount > 0 ? <Level score={score} /> : null}
          {isEmpty ? (
            <>
              <p>Mark a place you have been to and it lights up here.</p>
              <div className={styles.actions}>
                <Link className={styles.go} href={PLACES}>
                  Find a place
                  <GoArrow />
                </Link>
              </div>
            </>
          ) : null}
        </div>
        <div className={styles.room} data-map-room="" />
        {score.placeCount > 0 ? <NextPlace next={next} view={view} /> : null}
      </div>
    </section>
  );
}

function ShowAll({ count, name, onShow }: { count: number; name: string; onShow: () => void }) {
  return (
    <div className={styles.centered}>
      <button className={styles.more} onClick={onShow} type="button">
        Show all {number(count)} {name}
      </button>
    </div>
  );
}

function Collections({ score, view }: { score: Score; view: PassportView }) {
  const [showsAll, setShowsAll] = useState(false);
  const isPhone = useMedia("(width <= 900px)");
  const first = isPhone ? FIRST_COLLECTIONS.phone : FIRST_COLLECTIONS.desktop;
  const ordered = [...score.collections].sort(
    (left, right) => right.visited / right.total - left.visited / left.total
  );
  return (
    <section className={styles.light}>
      <div className={styles.inner}>
        <div className={styles.head}>
          <h2>Collections</h2>
          <p>One place can belong to several. It counts in each, and scores once.</p>
        </div>
        <ul className={styles.collections}>
          {ordered.slice(0, showsAll ? undefined : first).map(({ id, total, visited }) => (
            <li key={id}>
              <Link
                className={styles.collection}
                href={addressOf({ ...NO_FILTER, collection: id })}
              >
                <SmallMap sites={SITES_BY_COLLECTION.get(id) ?? []} view={view} />
                <b>{COLLECTION_BY_ID.get(id)?.name}</b>
                <span className={styles.share}>{`${visited} of ${total}`}</span>
              </Link>
            </li>
          ))}
        </ul>
        {showsAll ? null : (
          <ShowAll count={ordered.length} name="collections" onShow={() => setShowsAll(true)} />
        )}
      </div>
    </section>
  );
}

function Badges({ score }: { score: Score }) {
  const [showsAll, setShowsAll] = useState(false);
  const earned = score.badges.filter((badge) => badge.earned).length;
  const ordered = [...score.badges].sort(
    (left, right) =>
      Number(right.earned) - Number(left.earned) || right.have / right.need - left.have / left.need
  );
  return (
    <section className={`${styles.light} ${styles.cream}`}>
      <div className={styles.inner}>
        <div className={styles.head}>
          <h2>Badges</h2>
          <p>
            {earned > 0
              ? `${inWords(earned)} earned, ${score.badges.length - earned} to go.`
              : "None yet."}
          </p>
        </div>
        <ul className={styles.badges}>
          {ordered.slice(0, showsAll ? undefined : FIRST_BADGES).map((badge) => (
            <li className={badge.earned ? styles.earned : undefined} key={badge.id}>
              <i>
                <Icon name={badge.earned ? "done" : "flame"} />
              </i>
              <div>
                <b>{BADGE_BY_ID.get(badge.id)?.name}</b>
                <span>{BADGE_BY_ID.get(badge.id)?.description}</span>
              </div>
              <em>{badge.earned ? "Earned" : `${badge.have} of ${badge.need}`}</em>
            </li>
          ))}
        </ul>
        {showsAll ? null : (
          <ShowAll count={ordered.length} name="badges" onShow={() => setShowsAll(true)} />
        )}
      </div>
    </section>
  );
}

function Circuits({ view }: { view: PassportView }) {
  const [showsAll, setShowsAll] = useState(false);
  const ordered = CIRCUITS.map(({ id, name }) => {
    const sites = SITES_BY_CIRCUIT.get(id) ?? [];
    const visited = sites.filter((site) => view.visitedIds.has(site.id)).length;
    return { id, name, share: visited / Math.max(1, sites.length), total: sites.length, visited };
  }).sort((left, right) => right.share - left.share);
  return (
    <section className={styles.light}>
      <div className={styles.inner}>
        <div className={styles.head}>
          <h2>Circuits</h2>
          <p>Journeys that pilgrims make as one. Open one to plan what is left.</p>
        </div>
        <ul className={styles.circuits}>
          {ordered.slice(0, showsAll ? undefined : FIRST_CIRCUITS).map((circuit) => (
            <li key={circuit.id}>
              <Link href={`${PLANNER}?trail=${circuit.id}`}>
                <b>{circuit.name}</b>
                <span>
                  {circuit.visited === circuit.total
                    ? "Complete"
                    : `${circuit.visited} of ${circuit.total}`}
                </span>
                <span aria-hidden="true" className={styles.track}>
                  <i style={{ width: `${circuit.share * 100}%` }} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {showsAll ? null : (
          <ShowAll count={ordered.length} name="circuits" onShow={() => setShowsAll(true)} />
        )}
      </div>
    </section>
  );
}

function StartAgain() {
  const router = useRouter();
  const [isAsking, setIsAsking] = useState(false);
  const wipe = async () => {
    setIsAsking(false);
    if (await startAgain()) {
      router.push(START);
    }
  };
  if (!isAsking) {
    return (
      <div className={styles.again}>
        <button className={styles.quiet} onClick={() => setIsAsking(true)} type="button">
          Start again
        </button>
      </div>
    );
  }
  return (
    <div className={styles.again} role="alert">
      <p>This puts out every lamp, removes your dates and empties your trip list.</p>
      <button className={styles.solid} onClick={wipe} type="button">
        Yes, start again
      </button>
      <button className={styles.quiet} onClick={() => setIsAsking(false)} type="button">
        Keep my passport
      </button>
    </div>
  );
}

function WhereItIsKept({ passport }: { passport: PassportSnapshot }) {
  if (passport.isAccount) {
    return passport.isSaved ? (
      <p>Saved to your account.</p>
    ) : (
      <p>Not all of this is saved to your account yet.</p>
    );
  }
  if (!passport.isGuest) {
    return passport.isMember ? (
      <p>Kept on this device until your account opens.</p>
    ) : (
      <p>Kept on this device.</p>
    );
  }
  return (
    <p>
      Kept on this device only.{" "}
      <Link className={styles.dateLink} href={SIGN_IN_AND_KEEP}>
        Sign in to keep it
      </Link>
    </p>
  );
}

function Visits({ passport }: { passport: PassportSnapshot }) {
  const [showsAll, setShowsAll] = useState(false);
  const newestFirst = [...passport.visits].reverse();
  return (
    <section className={`${styles.light} ${styles.cream}`}>
      <div className={styles.inner}>
        <div className={styles.head}>
          <h2>Places you have visited</h2>
          <WhereItIsKept passport={passport} />
        </div>
        <ul className={styles.twoColumns}>
          {newestFirst
            .slice(0, showsAll ? undefined : FIRST_VISITS)
            .map(({ templeId, visitedOn }) => {
              const site = getSite(templeId);
              return site ? (
                <PlaceRow
                  isVisited
                  isWish={false}
                  key={templeId}
                  site={site}
                  visitedOn={visitedOn}
                />
              ) : null;
            })}
        </ul>
        {showsAll || newestFirst.length <= FIRST_VISITS ? null : (
          <ShowAll count={newestFirst.length} name="places" onShow={() => setShowsAll(true)} />
        )}
        <StartAgain />
      </div>
    </section>
  );
}

export default function PassportScreen() {
  const passport = usePassport();
  const view = useMemo(() => viewOf(passport), [passport]);
  const score = useMemo(() => scorePassport(view.visitedIds), [view]);
  return (
    <>
      <Hero passport={passport} score={score} view={view} />
      {score.placeCount > 0 ? (
        <>
          <Collections score={score} view={view} />
          <Badges score={score} />
          <Circuits view={view} />
          <Visits passport={passport} />
        </>
      ) : null}
      {passport.isOpen && score.placeCount === 0 && view.wishes.length > 0 ? (
        <section className={styles.light}>
          <div className={styles.inner}>
            <h2>{counted(view.wishes.length, "place")} on your trip list</h2>
            <p className={styles.muted}>They are kept for when you go.</p>
            <div className={styles.actions}>
              <Link className={styles.quiet} href={PLANNER}>
                Open the trip planner
              </Link>
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
