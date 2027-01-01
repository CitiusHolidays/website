"use client";

import { type RefObject, useEffect, useEffectEvent, useLayoutEffect } from "react";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** Whether somebody, or the browser for them, changed a field since the server drew it. */
function isFilled(field: Field) {
  if (field instanceof window.HTMLSelectElement) {
    const drawn = [...field.options].findIndex((option) => option.defaultSelected);
    return field.selectedIndex !== Math.max(drawn, 0);
  }
  if (field.type === "checkbox" || field.type === "radio") {
    return "checked" in field && field.checked !== field.defaultChecked;
  }
  return field.value !== field.defaultValue;
}

/**
 * A page can be typed in before its scripts are there, and React does not hear of it: the words stay on
 * screen, but the form behind them is empty. This hands every field filled by then to the form's own
 * handler, as if it was typed now. The fields themselves are not touched, so the cursor stays where it is,
 * and nothing is written anywhere.
 *
 * Use it in every form that the server draws, with `method="dialog"` on a `<form>`: sent before its
 * scripts are there, such a form does nothing. Any other would put its fields in the address bar.
 */
export function useEarlyInput(
  rootRef: RefObject<HTMLElement | null>,
  onChange: (event: { currentTarget: Field; target: Field }) => void
) {
  const handOver = useEffectEvent(onChange);
  useLayoutEffect(() => {
    for (const field of rootRef.current?.querySelectorAll<Field>("input, select, textarea") ?? []) {
      if (isFilled(field)) {
        handOver({ currentTarget: field, target: field });
      }
    }
  }, [rootRef]);
}

/**
 * Back to a page that was left brings its fields back, which the browser does by itself for every field
 * that differs from what the page was drawn with. React keeps those two the same, so the browser would
 * keep nothing. Not for a sign-in form.
 */
export function useFieldsOnBack(rootRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const letTheBrowserKeep = () => {
      for (const field of rootRef.current?.querySelectorAll("input") ?? []) {
        if (["email", "tel", "text"].includes(field.type)) {
          field.defaultValue = "";
        }
      }
    };
    window.addEventListener("pagehide", letTheBrowserKeep);
    return () => window.removeEventListener("pagehide", letTheBrowserKeep);
  }, [rootRef]);
}
