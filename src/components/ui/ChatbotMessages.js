"use client";

import {
  Building2,
  Check,
  Compass,
  FileText,
  LoaderCircle,
  Mountain,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { PUBLIC_EASE_OUT } from "@/lib/publicInteractionMotion";

const REQUEST_REFERENCE_PATTERN = /\sReference:\s([A-Za-z0-9][A-Za-z0-9._:-]{0,79})$/;

const CHATBOT_SUGGESTIONS = [
  {
    icon: Building2,
    prompt:
      "Help me shortlist destinations for a leadership offsite in Q4, with good hotels and local programme add-ons.",
    rest: "a leadership offsite",
    verb: "Plan",
  },
  {
    icon: Compass,
    prompt:
      "I want to explore a destination with Citius. Ask me the most useful questions before you suggest where to go.",
    rest: "the right destination",
    verb: "Find",
  },
  {
    icon: Mountain,
    prompt:
      "What should I know before planning Kailash Mansarovar or another pilgrimage route with Citius?",
    rest: "for a pilgrimage",
    verb: "Prepare",
  },
  {
    icon: FileText,
    prompt:
      "Help me prepare a concise travel brief that I can confirm before sending it to a Citius advisor.",
    rest: "a brief for an advisor",
    verb: "Draft",
  },
];

function splitErrorReference(message) {
  const match = message.match(REQUEST_REFERENCE_PATTERN);
  if (!match) {
    return { message, reference: "" };
  }
  return {
    message: message.slice(0, match.index).trim(),
    reference: match[1] || "",
  };
}

function CuratingIndicator() {
  return (
    <div className="flex items-center gap-2 text-public-muted text-sm">
      <span aria-hidden="true" className="flex items-center gap-1">
        {[0, 0.2, 0.4].map((delay) => (
          <span
            className="chatbot-curating-dot size-1.5 rounded-full bg-public-blue"
            key={delay}
            style={{ "--chatbot-curating-delay": `${delay}s` }}
          />
        ))}
      </span>
      Thinking
    </div>
  );
}

function useChatbotEntrance() {
  const shouldReduceMotion = !!useReducedMotion();
  return {
    animate: { opacity: 1, transform: "translate3d(0, 0, 0)" },
    initial: {
      opacity: 0,
      transform: shouldReduceMotion ? "none" : "translate3d(0, 8px, 0)",
    },
    transition: { duration: shouldReduceMotion ? 0 : 0.18, ease: PUBLIC_EASE_OUT },
  };
}

function getMessagePartKey(message, part) {
  return `${message.id}-${part.type}-${part.id}`;
}

function getTextParts(message) {
  return Array.isArray(message.parts) ? message.parts.filter((part) => part.type === "text") : [];
}

function hasVisibleText(message) {
  return getTextParts(message).some((part) => part.text?.trim());
}

function getMessageText(message) {
  return getTextParts(message)
    .flatMap((part) => {
      const text = part.text?.trim();
      return text ? [text] : [];
    })
    .join("\n");
}

function getTerminalAnnouncement(message, messages) {
  if (message.terminalState === "complete") {
    const completedResponseCount = messages.filter(
      (candidate) => candidate.role === "assistant" && candidate.terminalState === "complete"
    ).length;
    const responseText = getMessageText(message);
    return responseText
      ? `Citius Concierge response ${completedResponseCount}: ${responseText}`
      : `Citius Concierge response ${completedResponseCount} is ready.`;
  }
  if (message.terminalState === "cancelled") {
    return "Citius Concierge response was cancelled.";
  }
  if (["failed", "interrupted"].includes(message.terminalState)) {
    return "Citius Concierge response could not be completed.";
  }
  return "";
}

function unseenErrorAnnouncement(lastMessage, errorMessage, announcedTerminalKeys) {
  const errorKey = lastMessage
    ? `${lastMessage.id}:${lastMessage.terminalState || "error"}:error`
    : `error:${errorMessage}`;
  if (announcedTerminalKeys.current.has(errorKey)) {
    return "";
  }
  announcedTerminalKeys.current.add(errorKey);
  return "Citius Concierge response could not be completed.";
}

function unseenTerminalAnnouncement(lastMessage, messages, announcedTerminalKeys) {
  if (!(lastMessage?.role === "assistant" && lastMessage.terminalState)) {
    return "";
  }
  const terminalKey = `${lastMessage.id}:${lastMessage.terminalState}`;
  if (announcedTerminalKeys.current.has(terminalKey)) {
    return "";
  }
  const nextAnnouncement = getTerminalAnnouncement(lastMessage, messages);
  if (nextAnnouncement) {
    announcedTerminalKeys.current.add(terminalKey);
  }
  return nextAnnouncement;
}

export function ChatbotAnnouncement({
  announcedTerminalKeys,
  errorMessage,
  isActive,
  isLoading,
  messages,
}) {
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    if (!isActive) {
      setAnnouncement("");
      return;
    }

    const lastMessage = messages.at(-1);
    if (isLoading) {
      setAnnouncement("Citius Concierge is preparing a response.");
      return;
    }

    if (errorMessage) {
      setAnnouncement(unseenErrorAnnouncement(lastMessage, errorMessage, announcedTerminalKeys));
      return;
    }

    setAnnouncement(unseenTerminalAnnouncement(lastMessage, messages, announcedTerminalKeys));
  }, [announcedTerminalKeys, errorMessage, isActive, isLoading, messages]);

  return (
    <div aria-atomic="true" className="sr-only" role="status">
      {announcement}
    </div>
  );
}

const TOOL_LABELS = {
  getCitiusContactOptions: "Citius contact details",
  getCitiusProfile: "Citius company facts",
  getPilgrimageProgramDetails: "Published pilgrimage details",
  searchCitiusOfferings: "Citius travel options",
};

function ActivityRow({ complete, label }) {
  return (
    <li className="flex items-center gap-2.5 text-[13px] text-public-ink/80 leading-5">
      {complete ? (
        <span className="grid size-4 shrink-0 place-items-center rounded-full bg-public-blue text-white">
          <Check aria-hidden="true" className="size-2.5" strokeWidth={3} />
        </span>
      ) : (
        <LoaderCircle
          aria-hidden="true"
          className="size-4 shrink-0 animate-spin text-public-blue motion-reduce:animate-none"
        />
      )}
      {label}
    </li>
  );
}

function ActivityCard({ children }) {
  return (
    <ul className="my-1 w-fit max-w-full space-y-2 rounded-2xl bg-public-surface px-3.5 py-3 shadow-[0_0_0_1px_color-mix(in_oklch,var(--color-public-ink)_8%,transparent)]">
      {children}
    </ul>
  );
}

const ACTIVITY_PART_TYPES = new Set(["reasoning", "status", "tool"]);

// Consecutive tool, reasoning, and status parts read as one checklist card.
function groupAssistantParts(parts) {
  const groups = [];
  for (const part of parts) {
    const isActivity = ACTIVITY_PART_TYPES.has(part.type);
    const previous = groups.at(-1);
    if (isActivity && previous?.kind === "activity") {
      previous.parts.push(part);
    } else {
      groups.push({ kind: isActivity ? "activity" : "content", parts: [part] });
    }
  }
  return groups;
}

function ErrorCopy({ text }) {
  const details = splitErrorReference(text);
  return (
    <div className="space-y-2">
      <p className="text-red-900 text-sm leading-relaxed">{details.message}</p>
      {details.reference ? (
        <p className="font-mono text-[11px] text-red-800/80">Reference {details.reference}</p>
      ) : null}
    </div>
  );
}

function AssistantStructuredPart({ part }) {
  if (part.type === "text") {
    return (
      <MessageResponse className="chatbot-formatted break-words text-[15px] text-public-ink leading-6 [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:font-heading [&_h3]:font-semibold [&_h3]:text-[15px] [&_h3]:first:mt-0 [&_li]:mb-1 [&_ol]:my-2 [&_ol]:pl-5 [&_p:last-child]:mb-0 [&_p]:mb-2.5 [&_ul]:my-2 [&_ul]:pl-4">
        {part.text}
      </MessageResponse>
    );
  }
  if (part.type === "reasoning") {
    return (
      <ActivityRow
        complete={part.status === "complete"}
        label={
          part.status === "complete" ? "Relevant details checked" : "Checking relevant details"
        }
      />
    );
  }
  if (part.type === "tool") {
    const label = TOOL_LABELS[part.toolName] || "Citius travel details";
    const complete = part.status === "output-available";
    return (
      <ActivityRow
        complete={complete}
        label={complete ? `${label} checked` : `Checking ${label}`}
      />
    );
  }
  if (part.type === "status") {
    return part.status === "working" ? <ActivityRow complete={false} label={part.text} /> : null;
  }
  if (part.type === "error") {
    return <ErrorCopy text={part.text} />;
  }
  return null;
}

function ResponseActions({ message, onRegenerate, onRetry }) {
  if (message.terminalState === "complete") {
    return (
      <div className="mt-1.5 -ml-1.5 flex">
        <button
          aria-label="Regenerate response"
          className="inline-flex size-8 items-center justify-center rounded-full text-public-muted transition-colors duration-150 ease-out fine-hover:hover:bg-public-ink/5 fine-hover:hover:text-public-ink focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:outline-offset-2"
          onClick={onRegenerate}
          title="Regenerate response"
          type="button"
        >
          <RefreshCw aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    );
  }

  const copy = {
    cancelled: "Response stopped.",
    failed: "Response failed before it could finish.",
    interrupted: "Connection interrupted before completion.",
  }[message.terminalState];
  if (!copy) {
    return null;
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
      <span className="text-public-muted">{copy}</span>
      <button
        className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-public-night px-3 font-medium text-white transition-colors duration-150 ease-out fine-hover:hover:bg-public-blue focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:outline-offset-2"
        onClick={onRetry}
        type="button"
      >
        <RefreshCw aria-hidden="true" className="size-3.5" />
        Retry response
      </button>
    </div>
  );
}

export function ChatbotSuggestions({ onSelectPrompt }) {
  const entrance = useChatbotEntrance();
  const selectPrompt = (event) => onSelectPrompt(event.currentTarget.dataset.prompt);
  return (
    <m.div
      animate={entrance.animate}
      className="flex flex-1 flex-col px-3 pb-1 sm:px-4"
      initial={entrance.initial}
      transition={entrance.transition}
    >
      <div className="grid flex-1 place-items-center py-10">
        <p className="text-balance text-center font-heading font-semibold text-[1.6rem] text-public-ink leading-tight tracking-[-0.025em]">
          Where to next?
        </p>
      </div>
      <ul>
        {CHATBOT_SUGGESTIONS.map(({ icon: Icon, prompt, rest, verb }) => (
          <li key={prompt}>
            <button
              className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[14px] transition-colors duration-150 ease-out fine-hover:hover:bg-public-ink/[0.045] focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:-outline-offset-2"
              data-prompt={prompt}
              onClick={selectPrompt}
              type="button"
            >
              <Icon aria-hidden="true" className="size-4 shrink-0 text-public-blue" />
              <span className="min-w-0 truncate text-public-muted">
                <span className="font-semibold text-public-ink">{verb}</span> {rest}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </m.div>
  );
}

function AssistantMessage({ isLoading, isLast, message, onRegenerate, onRetry }) {
  if (isLoading && !hasVisibleText(message)) {
    const parts = message?.parts || [];
    if (!parts.some((part) => ACTIVITY_PART_TYPES.has(part.type))) {
      return <CuratingIndicator />;
    }
  }
  return (
    <div className="min-w-0 space-y-2.5">
      {groupAssistantParts(message.parts || []).map((group) =>
        group.kind === "activity" ? (
          <ActivityCard key={getMessagePartKey(message, group.parts[0])}>
            {group.parts.map((part) => (
              <AssistantStructuredPart key={getMessagePartKey(message, part)} part={part} />
            ))}
          </ActivityCard>
        ) : (
          <div className="min-w-0" key={getMessagePartKey(message, group.parts[0])}>
            <AssistantStructuredPart part={group.parts[0]} />
          </div>
        )
      )}
      {isLast ? (
        <ResponseActions message={message} onRegenerate={onRegenerate} onRetry={onRetry} />
      ) : null}
    </div>
  );
}

export function ChatbotMessageList({ messages, isLoading, errorMessage, onRetry, onRegenerate }) {
  const entrance = useChatbotEntrance();
  const lastMessage = messages.at(-1);
  const hasStreamingAssistant = lastMessage?.role === "assistant" && isLoading;
  const showCuratingBubble = isLoading && !hasStreamingAssistant;
  const hasStructuredError = lastMessage?.parts?.some((part) => part.type === "error");
  return (
    <div
      aria-busy={isLoading ? "true" : "false"}
      aria-label="Citius Concierge conversation"
      aria-live="off"
      className="space-y-6"
      role="log"
    >
      {messages.map((message) => (
        <m.div
          animate={entrance.animate}
          initial={entrance.initial}
          key={message.id}
          transition={entrance.transition}
        >
          {message.role === "user" ? (
            <div className="ml-auto w-fit max-w-[85%] rounded-[20px] rounded-br-md bg-public-night px-4 py-2.5 text-[15px] text-white leading-6">
              {(message.parts || []).map((part) =>
                part.type === "text" ? (
                  <p
                    className="whitespace-pre-wrap break-words"
                    key={getMessagePartKey(message, part)}
                  >
                    {part.text}
                  </p>
                ) : null
              )}
            </div>
          ) : (
            <AssistantMessage
              isLast={message.id === lastMessage?.id}
              isLoading={isLoading && message.id === lastMessage?.id}
              message={message}
              onRegenerate={onRegenerate}
              onRetry={onRetry}
            />
          )}
        </m.div>
      ))}
      {showCuratingBubble ? (
        <m.div
          animate={entrance.animate}
          initial={entrance.initial}
          transition={entrance.transition}
        >
          <CuratingIndicator />
        </m.div>
      ) : null}
      {errorMessage && !hasStructuredError ? (
        <m.div
          animate={entrance.animate}
          className="rounded-[18px] bg-red-50 p-4 shadow-[0_0_0_1px_var(--color-red-200)]"
          initial={entrance.initial}
          transition={entrance.transition}
        >
          <div className="flex items-start gap-3">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-red-700" />
            <div className="min-w-0 flex-1">
              <ErrorCopy text={errorMessage} />
              <button
                className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-red-900 px-3 font-medium text-white text-xs transition-colors hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-red-900 focus-visible:outline-offset-2"
                onClick={onRetry}
                type="button"
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
                Retry response
              </button>
            </div>
          </div>
        </m.div>
      ) : null}
    </div>
  );
}
