import { act } from "react";

const DEADLINE_MS = 10_000;
/** What a look at the page finds: something, or nothing yet. */
type Seen = Element | boolean | string | null | undefined;

const isIn = (selector: string) => {
  const front = [...document.querySelectorAll(selector)].at(-1);
  return Boolean(
    front && !front.hasAttribute("data-starting-style") && front.contains(document.activeElement)
  );
};

/** Waits until `seen` is true, however slow the machine. The caller's assertion says what never came. */
export async function until(seen: () => Seen, deadline = Date.now() + DEADLINE_MS) {
  if (seen() || Date.now() > deadline) {
    return;
  }
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  await until(seen, deadline);
}

/** Time for something that must NOT happen to happen. A slow machine cannot fail a test through it. */
export const aMoment = () =>
  act(async () => new Promise<void>((resolve) => setTimeout(resolve, 350)));

/** The question in front of a dialog is in and holds the focus. */
export const questionIsIn = () => isIn('[role="alertdialog"]');

/** The dialog is in, holds the focus, and no question is in front of it. */
export const dialogIsIn = () =>
  !document.querySelector('[role="alertdialog"]') && isIn('[role="dialog"]');

/** No dialog is left, and `opener`, when given, has the focus back. */
export const dialogIsGone = (opener?: Element | null) =>
  !document.querySelector('[role="dialog"], [role="alertdialog"]') &&
  (!opener || document.activeElement === opener);
