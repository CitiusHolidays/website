"use client";

import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useState } from "react";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const fieldsOf = (root: HTMLElement | null | undefined) => [
  ...(root?.querySelectorAll<Field>("input, select, textarea") ?? []),
];

const isTicked = (field: Field): field is HTMLInputElement =>
  field.type === "checkbox" || field.type === "radio";

/** Whether somebody, or the browser for them, changed a field since the server drew it. */
function isFilled(field: Field) {
  if (field instanceof window.HTMLSelectElement) {
    const drawn = [...field.options].findIndex((option) => option.defaultSelected);
    return field.selectedIndex !== Math.max(drawn, 0);
  }
  return isTicked(field)
    ? field.checked !== field.defaultChecked
    : field.value !== field.defaultValue;
}

/** The forms React has started. Any other on the page is the server's drawing. */
const started = new WeakSet<HTMLElement>();

interface Drawing {
  /** The field somebody was in. */
  inUse: Element | null;
  root: HTMLElement;
}
/** React can take the drawing off the page some time before it has the form to put in its place. */
const drawings = new Map<string, Drawing>();

/** The server's drawing of this form. It is looked for before React touches the page. */
function drawnByServer(name: string) {
  if (!("document" in globalThis)) {
    return null;
  }
  const root = [...document.querySelectorAll<HTMLElement>(`[data-early-input="${name}"]`)].find(
    (one) => !started.has(one)
  );
  if (root) {
    drawings.set(name, { inUse: document.activeElement, root });
  }
  return drawings.get(name) ?? null;
}

function bringOver(from: Field, to: Field) {
  if (isTicked(from) && isTicked(to)) {
    to.checked = from.checked;
  } else {
    to.value = from.value;
  }
}

function bringCursor(from: Field, to: Field) {
  // Somebody who went on to another field stays there.
  if (document.activeElement !== document.body) {
    return;
  }
  to.focus({ preventScroll: true });
  // A field for an email address or a number has no place for the cursor to read.
  if ("selectionStart" in from && from.selectionStart !== null && "setSelectionRange" in to) {
    to.setSelectionRange(from.selectionStart, from.selectionEnd);
  }
}

/** The filled fields of a form that starts now, with what was typed in them before. */
function filledBefore(root: HTMLElement, drawing: Drawing | null) {
  if (!drawing || drawing.root === root) {
    return fieldsOf(root).filter(isFilled);
  }
  const before = new Map(fieldsOf(drawing.root).map((field) => [field.name, field]));
  return fieldsOf(root).filter((field) => {
    const typed = before.get(field.name);
    const isFull = typed ? isFilled(typed) : false;
    if (typed && isFull) {
      bringOver(typed, field);
    }
    if (typed && typed === drawing.inUse) {
      bringCursor(typed, field);
    }
    return isFull;
  });
}

/**
 * A page can be typed in before its scripts are there, and React does not hear of it: the words stay on
 * screen, but the form behind them is empty. This hands every field filled by then to the form's own
 * handler, as if it was typed now. Nothing is written anywhere.
 *
 * Mostly React takes over the server's form as it stands, and the fields are not touched. When something
 * else on the page changes at that moment, React draws the form again without a word, and the words and
 * the cursor are brought over from the one it replaced.
 *
 * Use it in every form that the server draws. The form carries `data-early-input={name}`; what it does
 * when it is sent before its scripts are there is `PRIVATE_FORM`'s to say.
 */
export function useEarlyInput(
  name: string,
  rootRef: RefObject<HTMLElement | null>,
  onChange: (event: { currentTarget: Field; target: Field }) => void
) {
  const [drawing] = useState(() => drawnByServer(name));
  const handOver = useEffectEvent(onChange);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root && !started.has(root)) {
      started.add(root);
      drawings.delete(name);
      for (const field of filledBefore(root, drawing)) {
        handOver({ currentTarget: field, target: field });
      }
    }
  }, [drawing, name, rootRef]);
}

/**
 * Back to a page that was left brings its fields back, which the browser does by itself for every field
 * that differs from what the page was drawn with. React keeps those two the same, so the browser would
 * keep nothing. Not for a sign-in form.
 *
 * It also keeps nothing of a field with `autocomplete="off"`, so a field that must not be put among the
 * browser's suggestions carries `data-no-suggestions` instead: it has that only while the page is in use.
 */
export function useFieldsOnBack(rootRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const unsuggested = () =>
      rootRef.current?.querySelectorAll<HTMLInputElement>("[data-no-suggestions]") ?? [];
    const stopSuggestions = () => {
      for (const field of unsuggested()) {
        field.setAttribute("autocomplete", "off");
      }
    };
    const letTheBrowserKeep = () => {
      for (const field of unsuggested()) {
        field.removeAttribute("autocomplete");
      }
      for (const field of rootRef.current?.querySelectorAll("input") ?? []) {
        if (["email", "tel", "text"].includes(field.type)) {
          field.defaultValue = "";
        }
      }
    };
    stopSuggestions();
    window.addEventListener("pagehide", letTheBrowserKeep);
    // The browser can also bring the page back whole.
    window.addEventListener("pageshow", stopSuggestions);
    return () => {
      window.removeEventListener("pagehide", letTheBrowserKeep);
      window.removeEventListener("pageshow", stopSuggestions);
    };
  }, [rootRef]);
}
