"use client";

import { Square } from "lucide-react";
import { useRef } from "react";
import { PRIVATE_FORM } from "@/lib/privateForm";
import { SendIcon, useAnimatedIconTrigger } from "./AnimatedLucideIcons";

export function shouldSubmitChatKey(event) {
  const isComposing = event.isComposing || event.nativeEvent?.isComposing;
  return event.key === "Enter" && !event.shiftKey && !isComposing;
}

export function ChatbotComposer({
  input,
  inputRows,
  isLoading,
  onCancel,
  onInputChange,
  onSubmit,
}) {
  const sendIconRef = useRef(null);
  const sendIconTrigger = useAnimatedIconTrigger(sendIconRef);
  const handleKeyDown = (event) => {
    if (shouldSubmitChatKey(event)) {
      event.preventDefault();
      onSubmit(event);
    }
  };

  return (
    <div className="flex-shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4">
      <form
        {...PRIVATE_FORM}
        className="rounded-[22px] bg-public-surface p-2 shadow-[0_0_0_1px_color-mix(in_oklch,var(--color-public-ink)_11%,transparent),0_12px_30px_-18px_color-mix(in_oklch,var(--color-public-night)_40%,transparent)] transition-shadow duration-200 ease-out focus-within:shadow-[0_0_0_2px_color-mix(in_oklch,var(--color-public-blue)_55%,transparent),0_12px_30px_-18px_color-mix(in_oklch,var(--color-public-night)_40%,transparent)] motion-reduce:transition-none"
        onSubmit={onSubmit}
      >
        <label className="sr-only" htmlFor="citius-concierge-message">
          Ask Citius Concierge about your trip
        </label>
        <textarea
          aria-label="Chat message"
          className="block min-h-11 w-full resize-none overflow-y-auto bg-transparent px-2.5 py-2 text-[16px] text-public-ink leading-6 placeholder:text-public-muted/80 focus:outline-none sm:text-[15px]"
          id="citius-concierge-message"
          onChange={onInputChange}
          onKeyDown={handleKeyDown}
          placeholder="Ask anything about your trip…"
          rows={inputRows}
          style={{ maxHeight: inputRows > 1 ? `${inputRows * 24 + 20}px` : "44px" }}
          value={input}
        />
        <div className="flex items-center justify-between gap-3 pl-2.5">
          <p className="text-[11px] text-public-muted">No passport or payment details, please</p>
          {isLoading ? (
            <button
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-public-night px-4 font-medium text-sm text-white transition-colors duration-150 ease-out fine-hover:hover:bg-public-blue focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:outline-offset-2"
              onClick={onCancel}
              type="button"
            >
              <Square aria-hidden="true" className="size-3 fill-current" />
              Stop
            </button>
          ) : (
            <button
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-public-blue text-white transition-[background-color,transform] duration-150 ease-out fine-hover:hover:bg-public-night focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:outline-offset-2 active:scale-[0.96] disabled:cursor-not-allowed disabled:bg-public-ink/8 disabled:text-public-muted/70 disabled:active:scale-100 motion-reduce:active:scale-100"
              disabled={!input.trim()}
              type="submit"
              {...sendIconTrigger}
            >
              <SendIcon aria-hidden="true" ref={sendIconRef} size={18} />
              <span className="sr-only">Send message</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
