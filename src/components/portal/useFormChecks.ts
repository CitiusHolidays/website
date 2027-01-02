"use client";

import { type RefObject, useEffect, useEffectEvent, useState } from "react";
import {
  type FieldProblems,
  findFieldProblems,
  type NamedProblems,
} from "@/lib/portal/fieldProblems";
import { bringIntoView, showFirstMessage } from "./useAnswerInView";

interface Checks extends FieldProblems {
  /** Counts the saves that found something, so each one moves focus and is read out again. */
  attempt: number;
  /** How many fields the last save stopped at. */
  found: number;
}

const NOTHING: Checks = { attempt: 0, byId: {}, found: 0, loose: [] };
const FOCUSABLE = "input, select, textarea, button, [tabindex]";

function focusField(root: HTMLElement | null, id: string | undefined) {
  const field = id ? document.getElementById(id) : null;
  if (!(field && root?.contains(field))) {
    return;
  }
  // A group of choices takes focus on its first one.
  const target = field.matches(FOCUSABLE)
    ? field
    : field.querySelector<HTMLElement>('[role="checkbox"], input');
  bringIntoView(target ?? field);
}

/** Opens the folded parts of a form that hold a message, so none is hidden. */
function openFoldedParts(ids: string[]) {
  for (const id of ids) {
    const part = document.getElementById(id)?.closest("details");
    if (part) {
      part.open = true;
    }
  }
}

/** What was found before and is still wrong, in its latest words. */
function stillWrong(before: Checks, now: FieldProblems): Checks {
  const ids = Object.keys(before.byId);
  const left = ids.filter((id) => now.byId[id]);
  const nowLoose = new Set(now.loose);
  const loose = before.loose.filter((message) => nowLoose.has(message));
  const same =
    loose.length === before.loose.length &&
    left.length === ids.length &&
    left.every((id) => now.byId[id] === before.byId[id]);
  if (same) {
    return before;
  }
  const byId = Object.fromEntries(left.map((id) => [id, now.byId[id]]));
  return { ...before, byId, loose };
}

/**
 * Checks the fields inside `rootRef` when asked, and keeps each message until its field is right.
 * `PortalForm` does this for a form. Use the hook only where a form cannot go.
 */
export function useFormChecks({
  problems,
  rootRef,
  values,
}: {
  /** The form's own rules, by field name. The controls' rules are always checked too. */
  problems?: () => NamedProblems;
  rootRef: RefObject<HTMLElement | null>;
  /** A new value here means something typed may have put a field right. */
  values: unknown;
}) {
  const [checks, setChecks] = useState(NOTHING);
  // Some fields keep what is typed to themselves, so an edit is noted apart from `values`.
  const [edits, setEdits] = useState(0);
  const look = (root: HTMLElement) => findFieldProblems(root, problems?.());

  /** True when nothing needs attention. Otherwise every field says so and the first takes focus. */
  const check = () => {
    const root = rootRef.current;
    if (!root) {
      return true;
    }
    const now = look(root);
    const found = Object.keys(now.byId).length + now.loose.length;
    setChecks((before) => ({ ...now, attempt: found ? before.attempt + 1 : 0, found }));
    return found === 0;
  };

  const recheck = useEffectEvent(() => {
    const root = rootRef.current;
    if (checks.attempt && root) {
      const now = look(root);
      setChecks((before) => stillWrong(before, now));
    }
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new value is the signal to look again.
  useEffect(() => recheck(), [edits, values]);

  const focusFirst = useEffectEvent(() => {
    const ids = Object.keys(checks.byId);
    openFoldedParts(ids);
    if (ids.length > 0) {
      focusField(rootRef.current, ids[0]);
    } else if (rootRef.current) {
      showFirstMessage(rootRef.current);
    }
  });
  useEffect(() => {
    if (checks.attempt) {
      focusFirst();
    }
  }, [checks.attempt]);

  useEffect(() => {
    const root = rootRef.current;
    if (!(checks.attempt && root)) {
      return;
    }
    const noteEdit = ({ target }: Event) => {
      if (target instanceof Node && root.contains(target)) {
        setEdits((count) => count + 1);
      }
    };
    // On the document, which hears it after React: on the form, a message that goes would draw the
    // field with its old text before React has the new letter, and the letter would be lost.
    const page = root.ownerDocument;
    page.addEventListener("input", noteEdit);
    page.addEventListener("change", noteEdit);
    page.addEventListener("focusout", noteEdit);
    return () => {
      page.removeEventListener("input", noteEdit);
      page.removeEventListener("change", noteEdit);
      page.removeEventListener("focusout", noteEdit);
    };
  }, [checks.attempt, rootRef]);

  return { check, checks };
}

export type FormChecks = ReturnType<typeof useFormChecks>["checks"];
