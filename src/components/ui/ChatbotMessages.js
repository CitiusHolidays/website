"use client";

import { Building2, Compass, FileText, Mountain, RefreshCw, TriangleAlert } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import Image from "next/image";
import { memo, useEffect, useState } from "react";
import { MessageResponse } from "@/components/ai-elements/message";
import { clientAiText } from "@/lib/ai/uiMessageStream";
import { PUBLIC_EASE_OUT } from "@/lib/publicInteractionMotion";
import Bali from "@/static/destinations/bali.webp";
import Japan from "@/static/destinations/japan.webp";
import Kerala from "@/static/destinations/kerala.webp";
import Ladakh from "@/static/destinations/ladakh.webp";
import Switzerland from "@/static/destinations/switzerland.webp";
import Udaipur from "@/static/destinations/udaipur.webp";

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

function CuratingIndicator({ label = "Thinking" }) {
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
      {label}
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

/** What the page says went wrong, so a listener also knows whether to wait or to write less. */
function failureAnnouncement(error) {
  return splitErrorReference(error).message || "Citius Concierge response could not be completed.";
}

function getTerminalAnnouncement(message, messages) {
  if (message.terminalState === "complete") {
    const completedResponseCount = messages.filter(
      (candidate) => candidate.role === "assistant" && candidate.terminalState === "complete"
    ).length;
    const responseText = clientAiText(message).trim();
    return responseText
      ? `Citius Concierge response ${completedResponseCount}: ${responseText}`
      : `Citius Concierge response ${completedResponseCount} is ready.`;
  }
  if (message.terminalState === "cancelled") {
    return "Citius Concierge response was cancelled.";
  }
  if (["failed", "interrupted"].includes(message.terminalState)) {
    return failureAnnouncement(message.parts.find(({ type }) => type === "error")?.text ?? "");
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
  return failureAnnouncement(errorMessage);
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

// Generated illustrations of each place, shared with the home destination board.
const CHATBOT_PLACES = [
  { image: Ladakh, name: "Ladakh" },
  { image: Kerala, name: "Kerala" },
  { image: Udaipur, name: "Udaipur" },
  { image: Japan, name: "Japan" },
  { image: Bali, name: "Bali" },
  { image: Switzerland, name: "Switzerland" },
];

function placePrompt(name) {
  return `I'm thinking about ${name}. Ask me a few questions, then suggest how Citius could plan it.`;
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
  if (part.type === "status") {
    return <CuratingIndicator label={part.text} />;
  }
  if (part.type === "error") {
    return <ErrorCopy text={part.text} />;
  }
  return null;
}

function ResponseActions({ message, onAnswerAgain }) {
  if (message.terminalState === "complete") {
    return (
      <div className="mt-1.5 -ml-1.5 flex">
        <button
          aria-label="Regenerate response"
          className="inline-flex size-8 items-center justify-center rounded-full text-public-muted transition-colors duration-150 ease-out fine-hover:hover:bg-public-ink/5 fine-hover:hover:text-public-ink focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:outline-offset-2"
          onClick={onAnswerAgain}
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
        onClick={onAnswerAgain}
        type="button"
      >
        <RefreshCw aria-hidden="true" className="size-3.5" />
        Retry response
      </button>
    </div>
  );
}

// A slow sky wash behind the empty state: two soft light pools drift on the
// compositor (transform only) and hold still when reduced motion is on.
export function ChatbotSkyWash() {
  const shouldReduceMotion = !!useReducedMotion();
  const drift = (from, to, duration) =>
    shouldReduceMotion
      ? {}
      : {
          animate: { transform: [from, to] },
          transition: {
            duration,
            ease: "easeInOut",
            repeat: Number.POSITIVE_INFINITY,
            repeatType: "mirror",
          },
        };
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-96 overflow-hidden [mask-image:linear-gradient(180deg,black_50%,transparent)]"
    >
      <m.div
        className="absolute -top-24 -right-16 size-72 rounded-full bg-[radial-gradient(circle,color-mix(in_oklch,var(--color-public-blue)_30%,transparent)_0%,transparent_68%)]"
        style={{ transform: "translate3d(0, 0, 0)" }}
        {...drift("translate3d(0, 0, 0)", "translate3d(-36px, 28px, 0)", 14)}
      />
      <m.div
        className="absolute top-10 -left-20 size-64 rounded-full bg-[radial-gradient(circle,color-mix(in_oklch,var(--color-public-orange)_30%,transparent)_0%,transparent_68%)]"
        style={{ transform: "translate3d(0, 0, 0)" }}
        {...drift("translate3d(0, 0, 0)", "translate3d(40px, -18px, 0)", 17)}
      />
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
      <div className="flex flex-1 flex-col justify-center gap-4 py-6">
        <p className="px-1 font-heading font-semibold text-[1.6rem] text-public-ink leading-tight tracking-[-0.025em]">
          Where to next?
        </p>
        <ul className="-mx-3 flex snap-x snap-mandatory scroll-px-3 gap-2.5 overflow-x-auto px-3 [scrollbar-width:none] sm:-mx-4 sm:scroll-px-4 sm:px-4 [&::-webkit-scrollbar]:hidden">
          {CHATBOT_PLACES.map(({ image, name }, index) => (
            <m.li
              animate={entrance.animate}
              className="shrink-0 snap-start"
              initial={entrance.initial}
              key={name}
              transition={{
                ...entrance.transition,
                delay: entrance.transition.duration && index * 0.04,
              }}
            >
              <button
                className="group relative block h-36 w-28 overflow-hidden rounded-2xl bg-public-night text-left focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:outline-offset-2"
                data-prompt={placePrompt(name)}
                onClick={selectPrompt}
                type="button"
              >
                <Image
                  alt=""
                  className="object-cover transition-transform duration-300 ease-out fine-hover:group-hover:scale-[1.04] motion-reduce:transition-none"
                  fill
                  sizes="112px"
                  src={image}
                />
                <span className="absolute inset-0 bg-[linear-gradient(180deg,transparent_45%,color-mix(in_oklch,var(--color-public-night)_80%,transparent)_100%)]" />
                <span className="absolute inset-x-2.5 bottom-2 font-semibold text-[13px] text-white leading-tight">
                  {name}
                </span>
              </button>
            </m.li>
          ))}
        </ul>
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

function AssistantMessage({ isLast, message, onAnswerAgain }) {
  const parts = message.parts || [];
  if (parts.length === 0 && message.terminalState === "generating") {
    return <CuratingIndicator />;
  }
  return (
    <div className="min-w-0 space-y-2.5">
      {parts.map((part) => (
        <div className="min-w-0" key={getMessagePartKey(message, part)}>
          <AssistantStructuredPart part={part} />
        </div>
      ))}
      {isLast ? <ResponseActions message={message} onAnswerAgain={onAnswerAgain} /> : null}
    </div>
  );
}

function UserMessage({ message }) {
  return (
    <div className="ml-auto w-fit max-w-[85%] rounded-[20px] rounded-br-md bg-public-night px-4 py-2.5 text-[15px] text-white leading-6">
      {(message.parts || []).map((part) =>
        part.type === "text" ? (
          <p className="whitespace-pre-wrap break-words" key={getMessagePartKey(message, part)}>
            {part.text}
          </p>
        ) : null
      )}
    </div>
  );
}

/** Drawn again only when this message changes, so an answer's words do not redraw the ones above. */
const ChatMessage = memo(function MemoizedChatMessage({ isLast, message, onAnswerAgain }) {
  const entrance = useChatbotEntrance();
  return (
    <m.div animate={entrance.animate} initial={entrance.initial} transition={entrance.transition}>
      {message.role === "user" ? (
        <UserMessage message={message} />
      ) : (
        <AssistantMessage isLast={isLast} message={message} onAnswerAgain={onAnswerAgain} />
      )}
    </m.div>
  );
});

export function ChatbotMessageList({ messages, isLoading, errorMessage, onAnswerAgain }) {
  const entrance = useChatbotEntrance();
  const lastMessage = messages.at(-1);
  const hasStructuredError = lastMessage?.parts?.some((part) => part.type === "error");
  return (
    <div
      aria-busy={isLoading ? "true" : "false"}
      aria-label="Citius Concierge conversation"
      aria-live="off"
      className="space-y-6"
      role="log"
    >
      {messages.map((message) => {
        const isLast = message.id === lastMessage?.id;
        return (
          <ChatMessage
            isLast={isLast}
            key={message.id}
            message={message}
            onAnswerAgain={isLast ? onAnswerAgain : undefined}
          />
        );
      })}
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
                onClick={onAnswerAgain}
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
