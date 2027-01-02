"use client";

import { useEffect, useRef, useState } from "react";

/** What a save gives back. One that only starts it has to hand on what it waits for. */
export type Answer = Promise<void> | void;

/** Moves to a message or a field, as far as needed and no further, and has it read out. */
export function bringIntoView(target: HTMLElement) {
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: "nearest" });
}

const messagesIn = (part: Element) =>
  [...part.querySelectorAll<HTMLElement>('[role="alert"]')].filter(
    (one) => one.textContent?.trim() && !one.classList.contains("sr-only")
  );

function showMessage(message: HTMLElement | undefined) {
  if (message) {
    message.tabIndex = -1;
    message.classList.add("outline-none");
    bringIntoView(message);
  }
}

/** For a rule of the whole form, which has no field to move to. */
export const showFirstMessage = (part: Element) => showMessage(messagesIn(part)[0]);

interface Press {
  /** What had the focus, and what was typed in it: Enter in a field saves too. */
  from: Element | null;
  part: Element;
  /** What stood there before, such as a notice about a scan, with its words. */
  stood: Map<Element, string | null>;
  typed: ReturnType<typeof typedIn>;
}
const typedIn = (field: Element | null) => (field && "value" in field ? field.value : null);

/** The focus is where the press left it, or nowhere: a button that is switched off lets go of it. */
function isStillThere({ from, part, typed }: Press) {
  const now = part.ownerDocument.activeElement;
  return now === from ? typedIn(now) === typed : !now || now.contains(part);
}

/** What came or changed since the press, or else the answer to the last one, if it still stands. */
const answerTo = ({ part, stood }: Press, lastAnswer: Element | undefined) =>
  messagesIn(part).find((one) => stood.get(one) !== one.textContent) ??
  messagesIn(part).find((one) => one === lastAnswer);

/**
 * Whoever presses Save and is not served sees why. Once the save is over, its message in the part
 * that was pressed comes into view and takes the focus. Somebody who went on meanwhile keeps
 * the focus, and has it read out. `part` holds the button and what it says, and nothing of a neighbour.
 * `PortalForm` does this for a form. Use the hook only where a form cannot go.
 */
export function useAnswerInView() {
  const last = useRef<Press>(null);
  const answer = useRef<Element>(undefined);
  const [over, setOver] = useState<Press | null>(null);
  // After what the save changed is drawn. A save that worked took its message away, or its form.
  useEffect(() => {
    if (over && over === last.current) {
      const message = answerTo(over, answer.current);
      answer.current = message;
      if (isStillThere(over)) {
        showMessage(message);
      }
    }
  }, [over]);

  return async (part: Element, save: () => Answer) => {
    const from = part.ownerDocument.activeElement;
    const stood = new Map(messagesIn(part).map((one) => [one, one.textContent]));
    const press = { from, part, stood, typed: typedIn(from) };
    last.current = press;
    await Promise.resolve(save()).finally(() => setOver(press));
  };
}
