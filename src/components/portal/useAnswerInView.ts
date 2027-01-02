"use client";

import { useEffect, useRef } from "react";

/** What a save gives back: most forms wait for it, and some only start it. */
export type Answer = Promise<void> | void;

const WORKS_ON = ["input", "keydown", "pointerdown"] as const;

/** Moves to a message or a field, as far as needed and no further, and has it read out. */
export function bringIntoView(target: HTMLElement) {
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: "nearest" });
}

/** A busy phone draws what a save said some time after the save is over. */
const DRAWN_MS = 1000;

const messagesIn = (place: Element) =>
  [...place.querySelectorAll<HTMLElement>('[role="alert"]')].filter(
    (message) => message.textContent?.trim() && !message.classList.contains("sr-only")
  );

function showMessage(message: HTMLElement) {
  if (!message.hasAttribute("tabindex")) {
    message.tabIndex = -1;
    message.classList.add("outline-none");
  }
  bringIntoView(message);
}

/** For a rule of the whole form, which has no field to move to. */
export function showFirstMessage(place: Element) {
  const [message] = messagesIn(place);
  if (message) {
    showMessage(message);
  }
}

/** Looks out for the message that answers one press, until it came or the person works on. */
function lookOut(form: Element) {
  const place = form.closest('[role="dialog"]') ?? form;
  const before = new Map(messagesIn(place).map((message) => [message, message.textContent]));
  let isOpen = true;
  const end = () => {
    isOpen = false;
    observer.disconnect();
    for (const sign of WORKS_ON) {
      place.removeEventListener(sign, end, true);
    }
  };
  const look = () => {
    const news = messagesIn(place).find((message) => before.get(message) !== message.textContent);
    if (news) {
      end();
      showMessage(news);
    }
    return news !== undefined;
  };
  const { defaultView } = place.ownerDocument;
  const observer = new (defaultView ?? window).MutationObserver(look);
  observer.observe(place, { characterData: true, childList: true, subtree: true });
  for (const sign of WORKS_ON) {
    place.addEventListener(sign, end, true);
  }
  return { end, isOpen: () => isOpen && place.isConnected, look, place };
}

/**
 * Whoever presses Save and is not served sees why: the message that answers the press comes into view
 * and takes the focus. One that comes without a press, such as a colleague's save, moves nothing.
 * `PortalForm` does this for a form. Use the hook only where a form cannot go.
 */
export function useAnswerInView() {
  const lookingOut = useRef<ReturnType<typeof lookOut>>(null);
  useEffect(() => () => lookingOut.current?.end(), []);

  return async (form: Element, save: () => Answer) => {
    lookingOut.current?.end();
    const lookout = lookOut(form);
    lookingOut.current = lookout;
    const answer = save();
    await answer;
    // What the answer changes is drawn first.
    setTimeout(() => {
      // The same words again are no change on screen, so a message that still stands is shown again.
      if (lookout.isOpen() && !lookout.look()) {
        showFirstMessage(lookout.place);
      }
    });
    if (answer) {
      setTimeout(lookout.end, DRAWN_MS);
    }
  };
}
