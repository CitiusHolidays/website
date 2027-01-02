"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  type FocusEvent,
  type KeyboardEvent,
  Suspense,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { COLLECTIONS } from "@/data/sacredBharat/collections";
import { SITE_DESCRIPTIONS } from "@/data/sacredBharat/siteDescriptions";
import { type SacredSite, SITES } from "@/data/sacredBharat/sites";
import { getSite, sitePoints } from "@/lib/sacredBharat/catalogue";
import { scorePassport } from "@/lib/sacredBharat/scoring";
import { useEarlyInput } from "@/lib/useEarlyInput";
import { EarlyPress } from "../../ui/EarlyPress";
import SacredMap from "../map/SacredMap";
import type { LampMapHandle } from "../map/types";
import { changeFilter, readFilter, useFilter } from "./filter";
import { LampPicture, PASSPORT, PLACES, ScreenBand } from "./GameParts";
import { Icon } from "./icons";
import { markVisited, setWish, undoVisit } from "./moves";
import { PlaceRow } from "./PlaceRow";
import { usePassport } from "./passport";
import styles from "./passport.module.css";
import { findPlaces, isFiltering, PLACE_COUNT, STATES, viewOf } from "./places";
import { readOut, useSaid } from "./said";
import { useMedia } from "./useMedia";
import { counted, countedInWords, inWords, number, whereIs } from "./words";

const FIRST_ROWS = 24;
const MORE_ROWS = 36;
const ZOOM_STEP = 1.8;
const CLOSER = 3;
const MAX_ZOOM = 14;
/** Where the arrow keys begin for someone with an empty passport. */
const FIRST_KEY_PLACE = "kashi-vishwanath";
/** One place alone needs no chip or filter of its own. */
const PICKABLE_COLLECTIONS = COLLECTIONS.filter(({ id }) => id !== "kailash");
const EVERY_COLLECTION = [{ id: "" as const, name: "All places" }, ...PICKABLE_COLLECTIONS];
const NONE: ReadonlySet<string> = new Set();
const DIRECTIONS = new Map<string, readonly [right: number, down: number]>([
  ["ArrowLeft", [-1, 0]],
  ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]],
  ["ArrowDown", [0, 1]],
]);

/** Brings the list in line with the address. It draws nothing, so the page around it is static. */
function FilterFromAddress() {
  const params = useSearchParams();
  useEffect(() => readFilter(new URLSearchParams(params)), [params]);
  return null;
}

/**
 * A browser leaves a button that shows only in part where it is when the keyboard lands on it. A finger
 * also focuses what it presses, and a row that moves under it would lose the press.
 */
function showWhole({ currentTarget }: FocusEvent<HTMLButtonElement>) {
  if (currentTarget.matches(":focus-visible")) {
    currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

export function Filters({ found }: { found: number }) {
  const filter = useFilter();
  const rootRef = useRef<HTMLElement>(null);
  const change = ({
    target,
  }: {
    target: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  }) =>
    changeFilter(
      target.name === "collection"
        ? { collection: COLLECTIONS.find(({ id }) => id === target.value)?.id ?? "" }
        : { [target.name]: target.value }
    );
  useEarlyInput("places", rootRef, change);
  return (
    <search data-early-input="places" ref={rootRef}>
      <div className={styles.filters}>
        <label className={styles.search}>
          <Icon name="search" />
          <input
            aria-label="Search places"
            autoComplete="off"
            enterKeyHint="search"
            name="search"
            onChange={change}
            placeholder="Search a place"
            type="search"
            value={filter.search}
          />
        </label>
        <select
          aria-label="Collection"
          className={styles.collectionPicker}
          name="collection"
          onChange={change}
          value={filter.collection}
        >
          <option value="">All collections</option>
          {PICKABLE_COLLECTIONS.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="State" name="state" onChange={change} value={filter.state}>
          <option value="">All states</option>
          {STATES.map((state) => (
            <option key={state}>{state}</option>
          ))}
        </select>
      </div>
      <fieldset aria-label="Collections" className={styles.chips}>
        {EVERY_COLLECTION.map(({ id, name }) => (
          <button
            aria-pressed={filter.collection === id}
            key={id}
            onClick={() => changeFilter({ collection: id })}
            onFocus={showWhole}
            type="button"
          >
            {name}
          </button>
        ))}
      </fieldset>
      <div className="relative">
        <p className={styles.found} role="status">
          {found === PLACE_COUNT && `${PLACE_COUNT} places`}
          {found === 0 && "No place found. Try a city or a state."}
          {found > 0 && found < PLACE_COUNT && `${counted(found, "place")} found`}
        </p>
        <EarlyPress className="text-left text-public-muted" />
      </div>
    </search>
  );
}

function Tally({ placeCount, points }: { placeCount: number; points: number }) {
  const latest = useSaid();
  const said = latest?.isShown ? latest : null;
  if (placeCount === 0 && !said) {
    return null;
  }
  const total = `${number(points)} points in all`;
  return (
    <div className={styles.sum} data-map-avoid="">
      <p>
        <b>{said?.title ?? `${countedInWords(placeCount, "lamp")} lit`}</b>
        <span>
          {said?.detail ?? total}
          {said && placeCount > 0 ? (
            <em className={styles.total}>{`. ${number(points)} in all`}</em>
          ) : null}
        </span>
      </p>
      {placeCount > 0 ? (
        <Link className={`${styles.go} ${styles.goSmall}`} href={PASSPORT}>
          See my passport
        </Link>
      ) : null}
    </div>
  );
}

interface RowFacts {
  isVisited: boolean;
  isWish: boolean;
  visitedOn?: string;
}

function statusOf({ isVisited, isWish }: RowFacts) {
  if (isVisited) {
    return "Visited";
  }
  return isWish ? "On your trip list" : "Not visited";
}

function PlaceCard({
  factsOf,
  onClose,
  onCloser,
  sites,
}: {
  factsOf: (site: SacredSite) => RowFacts;
  onClose: () => void;
  onCloser: () => void;
  sites: readonly SacredSite[];
}) {
  const cardRef = useRef<HTMLDialogElement>(null);
  const [first] = sites;
  const isCrowd = sites.length > 1;
  const names = sites.map(({ id }) => id).join();

  useEffect(() => {
    if (names) {
      cardRef.current?.focus({ preventScroll: true });
    }
  }, [names]);
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    const card = cardRef.current;
    card?.addEventListener("keydown", closeOnEscape);
    return () => card?.removeEventListener("keydown", closeOnEscape);
  }, []);

  return (
    <dialog
      aria-label={isCrowd ? "Places here" : first.name}
      className={styles.card}
      open
      ref={cardRef}
      tabIndex={-1}
    >
      <button aria-label="Close" className={styles.close} onClick={onClose} type="button">
        <Icon name="close" />
      </button>
      {isCrowd ? (
        <>
          <h2>{inWords(sites.length)} places are close together here</h2>
          <button className={styles.quiet} onClick={onCloser} type="button">
            Zoom in here
          </button>
        </>
      ) : null}
      <ul>
        {sites.map((site) => (
          <PlaceRow key={site.id} site={site} {...factsOf(site)} />
        ))}
      </ul>
      {isCrowd ? null : <p className={styles.about}>{SITE_DESCRIPTIONS.get(first.id)}</p>}
    </dialog>
  );
}

export default function PlacesScreen() {
  const passport = usePassport();
  const filter = useFilter();
  const isPhone = useMedia("(width <= 900px)");
  const mapRef = useRef<LampMapHandle>(null);
  const mapAreaRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [card, setCard] = useState<readonly string[]>([]);
  const [isBig, setIsBig] = useState(false);
  const [more, setMore] = useState({ filter, rows: FIRST_ROWS });

  const view = useMemo(() => viewOf(passport), [passport]);
  const score = useMemo(() => scorePassport(view.visitedIds), [view]);
  const found = useMemo(() => findPlaces(filter), [filter]);
  const rows = more.filter === filter ? more.rows : FIRST_ROWS;
  const hidden = Math.max(0, found.length - rows);

  const mapState = useMemo(() => {
    const shown = new Set(found.map(({ id }) => id));
    return {
      dimmed: isFiltering(filter)
        ? new Set(SITES.flatMap(({ id }) => (shown.has(id) ? [] : [id])))
        : NONE,
      labels: [...view.visitedIds].reverse().slice(0, 5),
      lit: view.visitedIds,
      picked,
      planned: view.wishIds,
      route: [],
    };
  }, [filter, found, picked, view]);

  // A card that was open when the player left is not waiting when they come back.
  useLayoutEffect(() => () => setCard([]), []);

  // A lamp that was just lit, wherever it was pressed, is worth a look.
  const visitedRef = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const before = visitedRef.current;
    visitedRef.current = passport.isOpen ? view.visitedIds : null;
    const added = [...view.visitedIds].filter((id) => !before?.has(id));
    if (before && added.length === 1) {
      mapRef.current?.visit(added[0]);
    }
  }, [passport.isOpen, view]);

  const factsOf = ({ id }: SacredSite): RowFacts => ({
    isVisited: view.visitedIds.has(id),
    isWish: view.wishIds.has(id),
    visitedOn: passport.visits.find(({ templeId }) => templeId === id)?.visitedOn,
  });
  const openCard = (ids: string[]) => {
    setCard(ids);
    setPicked(ids.length === 1 ? ids[0] : null);
  };
  const closeCard = () => {
    openCard([]);
    mapAreaRef.current?.focus({ preventScroll: true });
  };
  const goCloser = () => {
    const [nearest] = card;
    closeCard();
    mapRef.current?.show(nearest, Math.min(MAX_ZOOM, (mapRef.current?.zoomLevel() ?? 1) * CLOSER));
  };
  const showMore = () => {
    const firstNew = rows;
    setMore({ filter, rows: rows + MORE_ROWS });
    requestAnimationFrame(() => {
      const row = listRef.current?.children[firstNew];
      row?.querySelector("button")?.focus({ preventScroll: true });
    });
  };

  const choose = (id: string) => {
    setPicked(id);
    mapRef.current?.show(id);
    const site = getSite(id);
    if (site) {
      const status = statusOf(factsOf(site));
      readOut(site.name, `${whereIs(site)}. ${status}. ${sitePoints(site)} points`);
    }
  };
  const zoomByKey = (factor: number) => {
    if (picked && factor > 1) {
      const zoom = mapRef.current?.zoomLevel() ?? 1;
      mapRef.current?.show(picked, Math.min(MAX_ZOOM, zoom * factor));
    } else {
      mapRef.current?.zoomBy(factor);
    }
  };
  /** What a key does to the chosen place. False when it does nothing there. */
  const pressKey = (key: string) => {
    const site = picked ? getSite(picked) : null;
    if (!site) {
      return false;
    }
    const { isVisited, isWish } = factsOf(site);
    if (key === "Enter" || key === " ") {
      (isVisited ? undoVisit : markVisited)(site);
      return true;
    }
    if (key.toLowerCase() === "p" && !isVisited) {
      setWish(site, !isWish);
      return true;
    }
    return false;
  };
  const moveByKey = (key: string) => {
    const direction = DIRECTIONS.get(key);
    if (direction) {
      const from = picked ?? view.lastVisited?.id ?? FIRST_KEY_PLACE;
      setCard([]);
      choose(mapRef.current?.step(from, ...direction) ?? from);
    } else if (key === "+" || key === "=") {
      zoomByKey(ZOOM_STEP);
    } else if (key === "-") {
      zoomByKey(1 / ZOOM_STEP);
    } else if (key === "Escape") {
      setCard([]);
      mapRef.current?.goHome();
    } else {
      return false;
    }
    return true;
  };
  const onMapKey = (event: KeyboardEvent) => {
    const isShortcut = event.ctrlKey || event.metaKey || event.altKey;
    if (!isShortcut && (moveByKey(event.key) || pressKey(event.key))) {
      event.preventDefault();
    }
  };
  const onMapFocus = () => {
    if (!picked && mapAreaRef.current?.matches(":focus-visible")) {
      choose(view.lastVisited?.id ?? FIRST_KEY_PLACE);
    }
  };
  const cardSites = card.flatMap((id) => getSite(id) ?? []);

  return (
    <div className={styles.places}>
      <Suspense fallback={null}>
        <FilterFromAddress />
      </Suspense>
      <ScreenBand
        current={PLACES}
        text="Press “Been here” to light its lamp."
        title="Which places have you been to?"
      />
      <section className={styles.light}>
        <div className={`${styles.inner} ${styles.split}`}>
          <div className={styles.mapColumn}>
            <div className={`${styles.panel} ${isBig ? styles.panelBig : ""}`} data-map-stage="">
              {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: the map is a widget with its own keys. */}
              <div
                aria-label={`Map of ${PLACE_COUNT} lamps. Arrow keys move from lamp to lamp, Enter marks a visit, P puts it on your trip list, plus and minus zoom. The list beside it has the same places.`}
                className={styles.panelMap}
                onFocus={onMapFocus}
                onKeyDown={onMapKey}
                ref={mapAreaRef}
                role="application"
                // biome-ignore lint/a11y/noNoninteractiveTabindex: the map is a widget with its own keys.
                tabIndex={0}
              >
                <SacredMap
                  isLive
                  mapRef={mapRef}
                  padding={isPhone ? 14 : 30}
                  places={SITES}
                  press={{
                    onHover: (id) => {
                      if (card.length === 0) {
                        setPicked(id);
                      }
                    },
                    onPick: openCard,
                  }}
                  state={mapState}
                />
              </div>
              <div className={styles.panelRoom} data-map-room="" />
              <div className={styles.zoom} data-map-avoid="">
                <button
                  aria-label="Zoom in"
                  onClick={() => mapRef.current?.zoomBy(ZOOM_STEP)}
                  type="button"
                >
                  <Icon name="plus" />
                </button>
                <button
                  aria-label="Zoom out"
                  onClick={() => mapRef.current?.zoomBy(1 / ZOOM_STEP)}
                  type="button"
                >
                  <Icon name="minus" />
                </button>
                <button
                  aria-label="Bigger map"
                  aria-pressed={isBig}
                  className={styles.grow}
                  onClick={() => setIsBig((was) => !was)}
                  type="button"
                >
                  <Icon name="grow" />
                </button>
              </div>
              <p aria-hidden="true" className={styles.keys}>
                Arrow keys move, Enter marks, P plans, + and − zoom
              </p>
              <Tally placeCount={score.placeCount} points={score.points} />
            </div>
            {cardSites.length > 0 ? (
              <PlaceCard
                factsOf={factsOf}
                onClose={closeCard}
                onCloser={goCloser}
                sites={cardSites}
              />
            ) : null}
            <ul className={styles.legend}>
              <li>
                <LampPicture look="lit" />
                Visited
              </li>
              <li>
                <LampPicture look="planned" />
                Want to go
              </li>
              <li>
                <LampPicture look="unlit" />
                Not yet
              </li>
            </ul>
          </div>
          <div className={styles.listColumn}>
            <Filters found={found.length} />
            <ul ref={listRef}>
              {found.slice(0, rows).map((site) => (
                <PlaceRow key={site.id} site={site} {...factsOf(site)} />
              ))}
            </ul>
            {hidden > 0 ? (
              <div className={styles.centered}>
                <button className={styles.more} onClick={showMore} type="button">
                  Show {Math.min(hidden, MORE_ROWS)} more
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
