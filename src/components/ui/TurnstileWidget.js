"use client";

import { useEffect, useRef } from "react";

const SCRIPT_ID = "cf-turnstile-script";
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";

/** A script that did not load is taken away, so the next widget can ask for it again. */
function addScript() {
  const script = document.createElement("script");
  script.id = SCRIPT_ID;
  script.src = SCRIPT_SRC;
  script.async = true;
  script.defer = true;
  script.addEventListener("error", () => script.remove(), { once: true });
  document.head.appendChild(script);
  return script;
}

/**
 * `onStart` says that a check is at work, `onNeedsPerson` that it shows a box to tick, `onTicked` that the
 * check goes on after it, and `onGone`
 * that the widget left the page.
 *
 * @param {{
 *   appearance?: "always" | "execute" | "interaction-only";
 *   siteKey: string;
 *   onVerify: (token: string) => void;
 *   onExpire?: () => void;
 *   onError?: () => void;
 *   onGone?: () => void;
 *   onStart?: () => void;
 *   onNeedsPerson?: () => void;
 *   onTicked?: () => void;
 * }} props
 */
export default function TurnstileWidget({
  appearance = "always",
  siteKey,
  onVerify,
  onExpire,
  onError,
  onGone,
  onStart,
  onNeedsPerson,
  onTicked,
}) {
  const containerRef = useRef(null);
  const callbacksRef = useRef({
    onError,
    onExpire,
    onGone,
    onNeedsPerson,
    onStart,
    onTicked,
    onVerify,
  });

  useEffect(() => {
    callbacksRef.current = {
      onError,
      onExpire,
      onGone,
      onNeedsPerson,
      onStart,
      onTicked,
      onVerify,
    };
  }, [onVerify, onExpire, onError, onGone, onStart, onNeedsPerson, onTicked]);

  useEffect(() => {
    if (!(siteKey && containerRef.current)) {
      return;
    }

    const container = containerRef.current;
    let renderedWidgetId = null;

    const renderWidget = () => {
      if (!(container && window.turnstile)) {
        return;
      }

      if (renderedWidgetId !== null) {
        try {
          window.turnstile.remove(renderedWidgetId);
        } catch {
          /* widget may already be gone */
        }
        renderedWidgetId = null;
      }

      renderedWidgetId = window.turnstile.render(container, {
        "after-interactive-callback": () => callbacksRef.current.onTicked?.(),
        appearance,
        "before-interactive-callback": () => callbacksRef.current.onNeedsPerson?.(),
        callback: (token) => callbacksRef.current.onVerify?.(token),
        "error-callback": () => callbacksRef.current.onError?.(),
        "expired-callback": () => callbacksRef.current.onExpire?.(),
        sitekey: siteKey,
        theme: "auto",
      });
    };

    const reportGone = () => callbacksRef.current.onGone?.();
    const reportError = () => callbacksRef.current.onError?.();
    let loadTarget = null;
    callbacksRef.current.onStart?.();

    if (window.turnstile) {
      renderWidget();
    } else {
      loadTarget = document.getElementById(SCRIPT_ID) ?? addScript();
      loadTarget.addEventListener("load", renderWidget, { once: true });
      loadTarget.addEventListener("error", reportError, { once: true });
    }

    return () => {
      if (loadTarget) {
        loadTarget.removeEventListener("load", renderWidget);
        loadTarget.removeEventListener("error", reportError);
      }
      if (renderedWidgetId !== null && window.turnstile) {
        try {
          window.turnstile.remove(renderedWidgetId);
        } catch {
          /* ignore */
        }
      }
      reportGone();
    };
  }, [appearance, siteKey]);

  if (!siteKey) {
    return null;
  }

  return (
    <fieldset
      aria-label="Security check"
      className="m-0 flex min-h-0 min-w-0 justify-center border-0 p-0"
      ref={containerRef}
    />
  );
}
