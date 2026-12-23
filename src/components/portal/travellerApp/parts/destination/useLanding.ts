import { useEffect, useRef } from "react";

const isLost = () => document.activeElement === document.body || !document.activeElement;

/**
 * A choice takes away the button that made it. The focus then goes to the way to change it: "Change"
 * beside the page, or the main button when no page is chosen. The answer may come before the dialog
 * has closed or after it, so the dialog reads `landing` and a focus that is lost later is brought back.
 */
export function useLanding(chosenId: string | null) {
  const content = useRef<HTMLDivElement>(null);
  const landing = useRef<HTMLElement | null>(null);
  const expected = useRef(false);
  useEffect(() => {
    if (!expected.current) {
      return;
    }
    expected.current = false;
    const button = chosenId
      ? content.current?.querySelector<HTMLElement>("[data-change-page]")
      : content.current
          ?.closest('[data-testid="traveller-app-part"]')
          ?.querySelector<HTMLElement>(".portal-record-main");
    landing.current = button ?? null;
    if (isLost()) {
      button?.focus();
    }
  }, [chosenId]);
  return {
    content,
    /** Around one choice: a refused one leaves the focus where it is. */
    land: async (choice: Promise<boolean>) => {
      expected.current = true;
      const done = await choice;
      if (!done) {
        expected.current = false;
      }
      return done;
    },
    landing,
    /** A question that is only closed gives the focus back to the button that opened it. */
    stay: () => {
      landing.current = null;
    },
  };
}
