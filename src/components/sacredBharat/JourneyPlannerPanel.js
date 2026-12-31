"use client";

import { Loader2, Sparkles, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SacredBharatContactHandoff } from "@/components/ui/ConciergeContactHandoff";
import TurnstileWidget from "@/components/ui/TurnstileWidget";
import { markClientAiMessageTerminal } from "@/lib/ai/uiMessageStream";
import { getTempleJourneyPlan, suggestNextJourneys } from "@/lib/sacredBharat/journeyPlanner";
import { streamJourneyPlannerResponse } from "@/lib/sacredBharat/journeyPlannerStream";
import { formatJourneyPlannerResponseError } from "@/lib/userFacingErrors";
import { cn } from "@/lib/utils";

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";
const SUGGESTION_COUNT = 4;

// Streamdown plus the optional code/math/mermaid plugins are only useful after a plan has
// arrived. Keep that renderer out of the Sacred Bharat first paint and fetch it when the
// response's markdown is first rendered.
let messageResponseModulePromise;

function loadMessageResponse() {
  if (!messageResponseModulePromise) {
    messageResponseModulePromise = import("@/components/ai-elements/message").then(
      (module) => module.MessageResponse
    );
  }
  return messageResponseModulePromise;
}

function LazyMessageResponse({ children, className }) {
  const [MessageResponse, setMessageResponse] = useState(null);

  useEffect(() => {
    let active = true;
    loadMessageResponse().then((module) => {
      if (active) {
        setMessageResponse(() => module);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  if (!MessageResponse) {
    return (
      <p className="text-brand-muted text-sm" role="status">
        Formatting your route details…
      </p>
    );
  }
  return <MessageResponse className={className}>{children}</MessageResponse>;
}

export function JourneyPlanResponse({ message }) {
  if (!message) {
    return null;
  }
  const terminalCopy = {
    cancelled: "Journey planning cancelled.",
    failed: "Journey planning failed before completion.",
    interrupted: "Journey planning was interrupted; the partial plan is preserved below.",
  }[message.terminalState];

  return (
    <div className="mt-6 space-y-3 font-sans text-brand-dark">
      {message.parts.map((part) => {
        const key = `${message.id}-${part.type}-${part.id}`;
        if (part.type === "text") {
          return (
            <LazyMessageResponse className="max-w-none" key={key}>
              {part.text}
            </LazyMessageResponse>
          );
        }
        if (part.type === "reasoning" || part.type === "status") {
          return (
            <p className="text-brand-muted text-sm" key={key} role="status">
              {part.status === "complete" ? "Journey details prepared" : "Preparing route details…"}
            </p>
          );
        }
        if (part.type === "error") {
          return (
            <p
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800 text-sm"
              key={key}
            >
              {part.text}
            </p>
          );
        }
        return null;
      })}
      {terminalCopy ? <p className="text-brand-muted text-xs">{terminalCopy}</p> : null}
    </div>
  );
}

function JourneySuggestion({ active, plan, setFocusTempleId }) {
  const handleSelect = () => setFocusTempleId(plan.temple.id);
  return (
    <button
      aria-pressed={active}
      className={cn(
        "min-h-11 rounded-full border px-4 text-left font-medium text-sm transition-colors",
        active
          ? "border-citius-orange bg-citius-orange/10 text-public-orange-ink"
          : "border-brand-border text-public-muted fine-hover:hover:border-citius-blue"
      )}
      onClick={handleSelect}
      type="button"
    >
      {plan.temple.name}
    </button>
  );
}

function journeyPlanButtonLabel(isLoading, terminalState) {
  if (isLoading) {
    return "Writing a route…";
  }
  if (["cancelled", "failed", "interrupted"].includes(terminalState)) {
    return "Try again";
  }
  return "Suggest a route with AI";
}

/**
 * A first idea of a route, written by the AI planner for one place at a time. `focusTempleIds` are
 * the places to choose from. Without any, the planner offers unvisited places worth the most points.
 *
 * @param {{ focusTempleIds?: readonly string[]; trailSlug?: string; visitedTempleIds: readonly string[] }} props
 */
export default function JourneyPlannerPanel({ focusTempleIds = [], trailSlug, visitedTempleIds }) {
  const [focusTempleId, setFocusTempleId] = useState(null);
  const [completedPlanTempleId, setCompletedPlanTempleId] = useState(null);
  const [planMessage, setPlanMessage] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [turnstileGeneration, setTurnstileGeneration] = useState(0);
  const turnstileToken = useRef("");
  const abortRef = useRef(null);
  const mountedRef = useRef(false);

  const chosen = focusTempleIds
    .slice(0, SUGGESTION_COUNT)
    .flatMap((id) => getTempleJourneyPlan(id, visitedTempleIds) ?? []);
  const suggestions =
    chosen.length > 0 ? chosen : suggestNextJourneys(visitedTempleIds, { limit: SUGGESTION_COUNT });
  const activeFocus =
    suggestions.find((plan) => plan.temple.id === focusTempleId)?.temple.id ??
    suggestions[0]?.temple.id ??
    null;

  const generatePlan = async () => {
    if (!activeFocus || isLoading) {
      return;
    }
    if (TURNSTILE_SITE_KEY && !turnstileToken.current) {
      setErrorMessage("Complete the security check first.");
      return;
    }

    setPlanMessage(null);
    setCompletedPlanTempleId(null);
    setErrorMessage("");
    setIsLoading(true);

    const abortController = new AbortController();
    abortRef.current = abortController;

    // Cloudflare accepts a token once, so every request uses it up.
    const token = turnstileToken.current;
    turnstileToken.current = "";
    setTurnstileGeneration((current) => current + 1);

    try {
      await streamJourneyPlannerResponse({
        focusTempleId: activeFocus,
        onMessage: (message) => {
          if (mountedRef.current && abortRef.current === abortController) {
            setPlanMessage(() => message);
            if (message.terminalState === "complete") {
              setCompletedPlanTempleId(activeFocus);
            }
          }
        },
        onStreamError: (message) => {
          if (mountedRef.current && abortRef.current === abortController) {
            setErrorMessage(() => message);
          }
        },
        signal: abortController.signal,
        trailSlug,
        turnstileToken: token || undefined,
        // A passport stays private. The planner needs the place, not where someone has been.
        visitedTempleIds: [],
      });
    } catch {
      if (mountedRef.current && !abortController.signal.aborted) {
        setErrorMessage(formatJourneyPlannerResponseError());
      }
    }
    if (abortRef.current === abortController) {
      abortRef.current = null;
    }
    setIsLoading(false);
  };

  const cancelPlan = () => {
    const abortController = abortRef.current;
    if (!abortController) {
      return;
    }
    abortRef.current = null;
    abortController.abort("user-cancelled");
    setPlanMessage((message) =>
      message ? markClientAiMessageTerminal(message, "cancelled") : message
    );
    setIsLoading(false);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort("component-unmounted");
      abortRef.current = null;
    };
  }, []);

  const clearTurnstileToken = () => {
    turnstileToken.current = "";
  };
  const keepTurnstileToken = (token) => {
    turnstileToken.current = token;
  };

  if (suggestions.length === 0) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-brand-border bg-white p-5 font-sans sm:p-6">
      <h3>A first idea of the route</h3>
      <p className="mt-1 mb-4 text-public-muted text-sm">
        An AI writes a day by day outline with the season and the nearest airport. It can be wrong,
        so check it with us before you book. We send it the place you pick, not your passport.
      </p>

      <div className="mb-4 flex flex-wrap gap-2">
        {suggestions.map((plan) => (
          <JourneySuggestion
            active={activeFocus === plan.temple.id}
            key={plan.temple.id}
            plan={plan}
            setFocusTempleId={setFocusTempleId}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-citius-blue px-5 font-semibold text-sm text-white fine-hover:hover:bg-citius-blue/90 disabled:opacity-60"
          disabled={isLoading || !activeFocus}
          onClick={generatePlan}
          type="button"
        >
          {isLoading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Sparkles className="size-4" />
          )}
          {journeyPlanButtonLabel(isLoading, planMessage?.terminalState)}
        </button>
        {isLoading ? (
          <button
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-citius-blue px-4 font-semibold text-citius-blue text-sm fine-hover:hover:bg-citius-blue/5"
            onClick={cancelPlan}
            type="button"
          >
            <Square className="size-3.5 fill-current" />
            Cancel
          </button>
        ) : null}
      </div>

      {TURNSTILE_SITE_KEY ? (
        <TurnstileWidget
          appearance="interaction-only"
          key={turnstileGeneration}
          onError={clearTurnstileToken}
          onExpire={clearTurnstileToken}
          onVerify={keepTurnstileToken}
          siteKey={TURNSTILE_SITE_KEY}
        />
      ) : null}
      <div role="status">
        {errorMessage ? (
          <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800 text-sm">
            {errorMessage}
          </p>
        ) : null}
      </div>

      <JourneyPlanResponse message={planMessage} />
      {planMessage?.terminalState === "complete" && completedPlanTempleId ? (
        <div className="mt-6">
          <SacredBharatContactHandoff
            context={{ entryPoint: "journey_planner", templeId: completedPlanTempleId }}
            key={completedPlanTempleId}
            triggerLabel="Plan this route with Citius"
          />
        </div>
      ) : null}
    </div>
  );
}
