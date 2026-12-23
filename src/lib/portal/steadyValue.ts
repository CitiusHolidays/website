"use client";

import { useEffect, useInsertionEffect, useRef, useState, useSyncExternalStore } from "react";
import { isRuntimeObject } from "@/lib/runtimeValues";

function isPlainObject<Value>(value: Value): value is Value & object {
  if (!isRuntimeObject(value) || Array.isArray(value)) {
    return false;
  }
  return [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

/**
 * True only for the same value, or for lists and plain objects that hold the same values all the way
 * down. A function, a date, a file or any other object is the same only when it is that very one.
 */
export function sameByValue<Left, Right>(left: Left, right: Right): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length && left.every((item, index) => sameByValue(item, right[index]))
    );
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const entries = Object.entries(left);
    const others = new Map(Object.entries(right));
    return (
      entries.length === others.size &&
      entries.every(([key, value]) => others.has(key) && sameByValue(value, others.get(key)))
    );
  }
  return false;
}

/**
 * `next`, built from the rows of `previous` wherever a row says the same as before, and `previous`
 * itself when the whole list does. An answer from the server is new from top to bottom even when one
 * row changed; this leaves only that row new.
 */
export function reuseRows<Row extends { id: unknown }>(
  previous: readonly Row[],
  next: readonly Row[]
): readonly Row[] {
  if (previous === next) {
    return previous;
  }
  const known = new Map(previous.map((row) => [row.id, row]));
  const rows = next.map((row) => {
    const before = known.get(row.id);
    return before !== undefined && sameByValue(before, row) ? before : row;
  });
  return rows.length === previous.length && rows.every((row, index) => row === previous[index])
    ? previous
    : rows;
}

/** The last value for as long as the new one says the same. */
export function useSteadyValue<Value>(value: Value): Value {
  const [kept, setKept] = useState(value);
  if (Object.is(kept, value) || sameByValue(kept, value)) {
    return kept;
  }
  setKept(value);
  return value;
}

/** Rows that keep their identity for as long as they say the same. */
export function useSteadyRows<Row extends { id: unknown }>(rows: readonly Row[]): readonly Row[] {
  const [kept, setKept] = useState(rows);
  const steady = reuseRows(kept, rows);
  if (steady !== kept) {
    setKept(steady);
  }
  return steady;
}

function createFieldsStore<Fields>(initial: Fields) {
  let last = initial;
  return {
    read: () => last,
    // Nothing is notified: only the next render needs to know what this one used.
    subscribe: () => () => undefined,
    write: (next: Fields) => {
      last = next;
    },
  };
}

function reuseFields<Fields extends object>(previous: Fields, next: Fields): Fields {
  const steady = { ...next };
  // SAFETY: Object.keys of a value of type Fields lists keys of Fields.
  for (const key of Object.keys(next) as (keyof Fields)[]) {
    if (sameByValue(previous[key], next[key])) {
      steady[key] = previous[key];
    }
  }
  return steady;
}

/**
 * The same object with every field that says the same as last time kept as it was, so what is drawn
 * from one field is drawn again only when that field changes.
 */
export function useSteadyFields<Fields extends object>(fields: Fields): Fields {
  const [store] = useState(() => createFieldsStore(fields));
  const last = useSyncExternalStore(store.subscribe, store.read, store.read);
  const steady = reuseFields(last, fields);
  useEffect(() => {
    store.write(steady);
  }, [steady, store]);
  return steady;
}

type EventAction = (...args: never[]) => void;

/**
 * The same functions under addresses that never change; each call goes to the newest one. Only for
 * functions that answer an event. One that is asked while drawing would leave old answers on screen.
 */
export function useSteadyActions<Actions extends Readonly<Record<string, EventAction>>>(
  actions: Actions
): Actions {
  const latestRef = useRef(actions);
  // Before any other effect of the same change, so no effect can call the previous function.
  useInsertionEffect(() => {
    latestRef.current = actions;
  }, [actions]);
  const [steady] = useState(() => {
    const callLatest =
      (key: string): EventAction =>
      (...args) =>
        latestRef.current[key]?.(...args);
    const entries = Object.keys(actions).map((key) => [key, callLatest(key)]);
    // SAFETY: the result has the keys of `actions`, each with a function that answers as its own does.
    return Object.fromEntries(entries) as Actions;
  });
  return steady;
}
