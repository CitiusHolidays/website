"use client";

import { type FormEvent, useId, useRef, useState } from "react";
import type { SacredSite } from "@/data/sacredBharat/sites";
import { PRIVATE_FORM } from "@/lib/privateForm";
import { sitePoints } from "@/lib/sacredBharat/catalogue";
import { parseVisitDate } from "@/lib/sacredBharat/passportDraft";
import { LampPicture } from "./GameParts";
import { markVisited, setVisitDate, setWish, undoVisit } from "./moves";
import styles from "./passport.module.css";
import { MONTH_NAMES, number, visitDate, whereIs } from "./words";

const DAYS = Array.from({ length: 31 }, (_, index) => index + 1);
const twoDigits = (value: string) => value.padStart(2, "0");

function DateForm({
  id,
  onDone,
  site,
  visitedOn,
}: {
  id: string;
  onDone: () => void;
  site: SacredSite;
  visitedOn: string | undefined;
}) {
  const [oldYear = "", oldMonth = "", oldDay = ""] = visitedOn?.split("-") ?? [];
  const [year, setYear] = useState(oldYear);
  const [month, setMonth] = useState(oldMonth);
  const [day, setDay] = useState(oldDay);
  const [hasProblem, setHasProblem] = useState(false);
  const yearRef = useRef<HTMLInputElement>(null);
  const problemId = useId();

  const save = (event: FormEvent) => {
    event.preventDefault();
    const parts = [year.trim(), month, month && day].filter(Boolean).map(twoDigits);
    const date = parseVisitDate(parts.join("-"), Date.now());
    if (date) {
      setVisitDate(site, date);
      onDone();
    } else {
      setHasProblem(true);
      yearRef.current?.focus();
    }
  };
  const remove = () => {
    setVisitDate(site, null);
    onDone();
  };

  return (
    <form {...PRIVATE_FORM} className={styles.dateForm} id={id} noValidate onSubmit={save}>
      <label>
        Year
        <input
          aria-describedby={hasProblem ? problemId : undefined}
          aria-invalid={hasProblem}
          autoComplete="off"
          enterKeyHint="done"
          inputMode="numeric"
          maxLength={4}
          name="year"
          onChange={(event) => setYear(event.target.value)}
          ref={yearRef}
          value={year}
        />
      </label>
      <label>
        Month
        <select name="month" onChange={(event) => setMonth(event.target.value)} value={month}>
          <option value="">Not sure</option>
          {MONTH_NAMES.map((name, index) => (
            <option key={name} value={twoDigits(String(index + 1))}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {month ? (
        <label>
          Day
          <select name="day" onChange={(event) => setDay(event.target.value)} value={day}>
            <option value="">Not sure</option>
            {DAYS.map((value) => (
              <option key={value} value={twoDigits(String(value))}>
                {value}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <button className={styles.solid} type="submit">
        Save date
      </button>
      {visitedOn ? (
        <button className={styles.quiet} onClick={remove} type="button">
          Remove date
        </button>
      ) : null}
      {hasProblem ? (
        <p id={problemId}>Give a year from 1900 on, and a day that has passed.</p>
      ) : null}
    </form>
  );
}

export interface PlaceRowProps {
  isVisited: boolean;
  isWish: boolean;
  /** Makes "Want to go" the main button, for screens about the next trip. */
  prefersWish?: boolean;
  site: SacredSite;
  /** The stop's place in a list, shown instead of its lamp. */
  turn?: number;
  visitedOn?: string;
}

/** One main button in both states, so that the keyboard stays where it is after a press. */
function PlaceButtons({
  isOnList,
  isVisited,
  onUndo,
  prefersWish,
  site,
}: {
  isOnList: boolean;
  isVisited: boolean;
  onUndo: () => void;
  prefersWish: boolean;
  site: SacredSite;
}) {
  const visit = isVisited
    ? { label: `Undo visit to ${site.name}`, press: onUndo, text: "Undo" }
    : { label: `Been here: ${site.name}`, press: () => markVisited(site), text: "Been here" };
  const wish = isOnList ? "Take off list" : "Want to go";
  return (
    <div className={styles.placeButtons}>
      <button
        aria-label={visit.label}
        className={isVisited || prefersWish ? styles.quiet : styles.solid}
        onClick={visit.press}
        type="button"
      >
        {visit.text}
      </button>
      {isVisited ? null : (
        <button
          aria-label={`${wish}: ${site.name}`}
          className={prefersWish && !isOnList ? styles.solid : styles.quiet}
          onClick={() => setWish(site, !isOnList)}
          type="button"
        >
          {wish}
        </button>
      )}
    </div>
  );
}

function pointsText(site: SacredSite, isOnList: boolean) {
  const points = `${number(sitePoints(site))} points`;
  return isOnList ? `On your trip list, ${points}` : points;
}

function visitText(site: SacredSite, visitedOn: string | undefined) {
  const visited = visitedOn ? `Visited ${visitDate(visitedOn)}` : "Visited";
  return `${visited}, ${number(sitePoints(site))} points earned`;
}

function lampLook(isVisited: boolean, isOnList: boolean) {
  if (isVisited) {
    return "lit";
  }
  return isOnList ? "planned" : "unlit";
}

export function PlaceRow({
  isVisited,
  isWish,
  prefersWish = false,
  site,
  turn,
  visitedOn,
}: PlaceRowProps) {
  const [isDating, setIsDating] = useState(false);
  const formId = useId();
  const dateButtonRef = useRef<HTMLButtonElement>(null);
  const isOnList = isWish && !isVisited;
  const showsForm = isVisited && isDating;
  const dateText = visitedOn ? "Change date" : "Add a date";

  const closeDate = () => {
    setIsDating(false);
    dateButtonRef.current?.focus({ preventScroll: true });
  };
  const undo = () => {
    setIsDating(false);
    undoVisit(site);
  };

  return (
    <li className={`${styles.place} ${isVisited ? styles.isLit : ""}`} data-place={site.id}>
      {turn ? (
        <span className={styles.turn}>{turn}</span>
      ) : (
        <LampPicture look={lampLook(isVisited, isOnList)} />
      )}
      <div className={styles.placeText}>
        <b>{site.name}</b>
        <span>{whereIs(site)}</span>
        <span className={styles.placePoints}>
          {isVisited ? visitText(site, visitedOn) : pointsText(site, isOnList)}
        </span>
        {isVisited ? (
          <button
            aria-controls={showsForm ? formId : undefined}
            aria-expanded={isDating}
            aria-label={`${dateText}: ${site.name}`}
            className={styles.dateLink}
            onClick={() => setIsDating((isOpen) => !isOpen)}
            ref={dateButtonRef}
            type="button"
          >
            {dateText}
          </button>
        ) : null}
      </div>
      <PlaceButtons
        isOnList={isOnList}
        isVisited={isVisited}
        onUndo={undo}
        prefersWish={prefersWish}
        site={site}
      />
      {showsForm ? (
        <DateForm id={formId} onDone={closeDate} site={site} visitedOn={visitedOn} />
      ) : null}
    </li>
  );
}
