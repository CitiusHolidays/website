"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { SacredBharatContactHandoff } from "@/components/ui/ConciergeContactHandoff";
import { CIRCUITS } from "@/data/sacredBharat/circuits";
import { type SacredSite, SITES } from "@/data/sacredBharat/sites";
import { getCircuit, getSite, type PlannableCircuit } from "@/lib/sacredBharat/catalogue";
import JourneyPlannerPanel from "../JourneyPlannerPanel";
import SacredMap from "../map/SacredMap";
import { PLACES, PLANNER, ScreenBand } from "./GameParts";
import { forgetCircuit, wishForAll, wouldAdd } from "./moves";
import { PlaceRow } from "./PlaceRow";
import { usePassport } from "./passport";
import styles from "./passport.module.css";
import { type PassportView, placesNear, SITES_BY_CIRCUIT, viewOf } from "./places";
import { SmallMap } from "./SmallMap";
import { TRAIL_PHOTOS } from "./trailPhotos";
import { counted, countedInWords, number } from "./words";

const NOBODY: ReadonlySet<string> = new Set();
const SUGGESTIONS = 3;
/** The longest destination an enquiry takes. */
const DESTINATION_LENGTH = 240;
/** Those with a photo come first, as in the approved version. */
const TRAILS = [...CIRCUITS].sort(
  (left, right) => Number(TRAIL_PHOTOS.has(right.id)) - Number(TRAIL_PHOTOS.has(left.id))
);
const FIRST_TRAILS = 6;
const START_PLACE = "kashi-vishwanath";

/** Every stop by name, or as many as fit and how many are left. */
export function destinationOf(sites: readonly SacredSite[]) {
  let text = "";
  for (const [index, { name }] of sites.entries()) {
    const next = text ? `${text}, ${name}` : name;
    const left = sites.length - index;
    const ending = ` and ${left} more`;
    if (next.length + (left > 1 ? ending.length : 0) > DESTINATION_LENGTH) {
      return `${text}${ending}`;
    }
    text = next;
  }
  return text;
}

function PlannerMap({ route, view }: { route: readonly string[]; view: PassportView }) {
  const state = useMemo(
    () => ({
      dimmed: NOBODY,
      labels: route,
      lit: view.visitedIds,
      picked: null,
      planned: view.wishIds,
      route,
    }),
    [route, view]
  );
  return (
    <div className={styles.mapColumn}>
      <div className={styles.panel} data-map-stage="">
        <SacredMap isLive padding={34} places={SITES} state={state} />
      </div>
    </div>
  );
}

function PlannedCircuits({ view }: { view: PassportView }) {
  if (view.plannedCircuits.length === 0) {
    return null;
  }
  return (
    <>
      <h3 className={styles.part}>Trails you planned</h3>
      <ul>
        {view.plannedCircuits.map(({ id, name }) => (
          <li className={styles.place} key={id}>
            <span />
            <div className={styles.placeText}>
              <b>{name}</b>
              <span>{counted(getCircuit(id)?.siteIds.length ?? 0, "stop")}</span>
            </div>
            <div className={styles.placeButtons}>
              <Link
                aria-label={`Open ${name}`}
                className={styles.solid}
                href={`${PLANNER}?trail=${id}`}
              >
                Open
              </Link>
              <button
                aria-label={`Take off list: ${name}`}
                className={styles.quiet}
                onClick={() => forgetCircuit(id, name)}
                type="button"
              >
                Take off list
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function listTitle(isOpen: boolean, wishCount: number) {
  if (wishCount > 0) {
    return `${countedInWords(wishCount, "place")} on your list`;
  }
  return isOpen ? "Your list is empty" : "Opening your list";
}

function MyList({ isOpen, view }: { isOpen: boolean; view: PassportView }) {
  const { lastVisited, visitedIds, wishes } = view;
  const near = lastVisited ?? wishes[0] ?? getSite(START_PLACE);
  const suggestions = near ? placesNear(near, view, SUGGESTIONS) : [];
  const [first] = wishes;
  return (
    <div className={styles.listColumn}>
      <h2>{listTitle(isOpen, wishes.length)}</h2>
      {first ? (
        <>
          <ol className={styles.placeList}>
            {wishes.map((site, index) => (
              <PlaceRow
                isVisited={false}
                isWish
                key={site.id}
                prefersWish
                site={site}
                turn={index + 1}
              />
            ))}
          </ol>
          <div className={styles.part}>
            <SacredBharatContactHandoff
              context={{ entryPoint: "journey_planner", templeId: first.id }}
              destination={destinationOf(wishes)}
              triggerLabel="Ask Citius to plan it"
            />
          </div>
        </>
      ) : null}
      <PlannedCircuits view={view} />
      <h3 className={styles.part}>
        {lastVisited ? `Close to ${lastVisited.name}` : "Places to begin with"}
      </h3>
      <ul>
        {suggestions.map((site) => (
          <PlaceRow isVisited={false} isWish={false} key={site.id} prefersWish site={site} />
        ))}
      </ul>
      <div className={styles.part}>
        <JourneyPlannerPanel
          focusTempleIds={wishes.map(({ id }) => id)}
          visitedTempleIds={[...visitedIds]}
        />
      </div>
    </div>
  );
}

function OneTrail({ circuit, view }: { circuit: PlannableCircuit; view: PassportView }) {
  const sites = circuit.siteIds.flatMap((id) => getSite(id) ?? []);
  const adds = wouldAdd(sites, view.visitedIds, view.wishIds);
  const about = CIRCUITS.find(({ id }) => id === circuit.id)?.description;
  const isDone = sites.length > 0 && sites.every(({ id }) => view.visitedIds.has(id));
  return (
    <div className={styles.listColumn}>
      <h2>{circuit.name}</h2>
      <p className={styles.muted}>
        {[about, `${counted(sites.length, "stop")}.`].filter(Boolean).join(" ")}
      </p>
      <div className={styles.actions}>
        {adds > 0 ? (
          <button className={styles.solid} onClick={() => wishForAll(sites)} type="button">
            Add {counted(adds, "stop")} to my list
          </button>
        ) : (
          <b>{isDone ? "You have been to every stop." : "On your list."}</b>
        )}
        <Link className={styles.textLink} href={PLANNER}>
          See my trip list
        </Link>
      </div>
      <div className={styles.part}>
        <SacredBharatContactHandoff
          context={{ entryPoint: "trail", trailSlug: circuit.id }}
          key={circuit.id}
          triggerLabel="Ask Citius to plan this trail"
        />
      </div>
      <ol className={styles.placeList}>
        {sites.map((site, index) => (
          <PlaceRow
            isVisited={view.visitedIds.has(site.id)}
            isWish={view.wishIds.has(site.id)}
            key={site.id}
            prefersWish
            site={site}
            turn={index + 1}
          />
        ))}
      </ol>
      <div className={styles.part}>
        <JourneyPlannerPanel
          focusTempleIds={circuit.siteIds.filter((id) => !view.visitedIds.has(id))}
          key={circuit.id}
          trailSlug={circuit.id}
          visitedTempleIds={[...view.visitedIds]}
        />
      </div>
    </div>
  );
}

function Trails({ view }: { view: PassportView }) {
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? TRAILS : TRAILS.slice(0, FIRST_TRAILS);
  return (
    <section className={`${styles.light} ${styles.cream}`}>
      <div className={styles.inner}>
        <div className={styles.head}>
          <h2>Ready-made trails</h2>
          <p>Add every stop you have not been to yet.</p>
        </div>
        <ul className={styles.trails}>
          {shown.map(({ id, name }) => {
            const sites = SITES_BY_CIRCUIT.get(id) ?? [];
            const photo = TRAIL_PHOTOS.get(id);
            const adds = wouldAdd(sites, view.visitedIds, view.wishIds);
            const isDone = sites.every((site) => view.visitedIds.has(site.id));
            return (
              <li key={id}>
                {photo ? (
                  <span className={styles.trailPicture}>
                    <Image
                      alt={photo.alt}
                      fill
                      sizes="(width <= 900px) 100vw, 400px"
                      src={photo.src}
                    />
                  </span>
                ) : (
                  <SmallMap sites={sites} view={view} />
                )}
                <div className={styles.trailText}>
                  <h3>{name}</h3>
                  <p>{counted(sites.length, "stop")}</p>
                  <div className={styles.placeButtons}>
                    <button
                      aria-label={adds > 0 ? `Add ${counted(adds, "stop")}: ${name}` : undefined}
                      className={styles.solid}
                      disabled={adds === 0}
                      onClick={() => wishForAll(sites)}
                      type="button"
                    >
                      {adds > 0 && `Add ${counted(adds, "stop")}`}
                      {adds === 0 && (isDone ? "All visited" : "On your list")}
                    </button>
                    <Link
                      aria-label={`See the trail: ${name}`}
                      className={styles.quiet}
                      href={`${PLANNER}?trail=${id}`}
                    >
                      See the trail
                    </Link>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        {showsAll ? null : (
          <div className={styles.centered}>
            <button className={styles.more} onClick={() => setShowsAll(true)} type="button">
              Show all {number(TRAILS.length)} trails
            </button>
          </div>
        )}
        <p className={styles.credits}>
          Photos:{" "}
          {[...TRAIL_PHOTOS.values()].map(({ author, licence, source }, index) => (
            <span key={source}>
              {index > 0 ? ", " : ""}
              <a href={source} rel="noreferrer" target="_blank">
                {author}
              </a>
              {licence ? ` (${licence})` : " (public domain)"}
            </span>
          ))}
          . All from Wikimedia Commons, cropped.
        </p>
      </div>
    </section>
  );
}

function Planner({ circuit }: { circuit: PlannableCircuit | null }) {
  const passport = usePassport();
  const view = useMemo(() => viewOf(passport), [passport]);
  const route = useMemo(
    () => (circuit ? circuit.siteIds : view.wishes.map(({ id }) => id)),
    [circuit, view]
  );
  return (
    <div className={styles.planner}>
      <ScreenBand
        current={PLANNER}
        text="Put the places you want to visit in one list. Citius plans the trip."
        title="Where to next?"
      />
      <section className={styles.light}>
        <div className={`${styles.inner} ${styles.split}`}>
          <PlannerMap route={route} view={view} />
          {circuit ? (
            <OneTrail circuit={circuit} view={view} />
          ) : (
            <MyList isOpen={passport.isOpen} view={view} />
          )}
        </div>
      </section>
      <Trails view={view} />
      {view.visitedIds.size === 0 && passport.isOpen ? (
        <section className={styles.light}>
          <div className={styles.inner}>
            <p className={styles.muted}>
              Been to some of these already?{" "}
              <Link className={styles.dateLink} href={PLACES}>
                Light their lamps
              </Link>
            </p>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function PlannerFromAddress() {
  const trail = useSearchParams().get("trail");
  return <Planner circuit={trail ? getCircuit(trail) : null} />;
}

export default function PlannerScreen() {
  return (
    <Suspense fallback={<Planner circuit={null} />}>
      <PlannerFromAddress />
    </Suspense>
  );
}
