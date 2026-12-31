"use client";

import { MessageCircle } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { loadOnce } from "@/lib/loadOnce";
import { PUBLIC_EASE_OUT } from "@/lib/publicInteractionMotion";

/**
 * The chat window carries the conversation client and the Markdown renderer, which is most of the
 * public site's script. Nothing on a page needs it until someone reaches for the launcher, so it
 * loads on the first sign of intent (pointer over, focus, or press) and then stays mounted, closed,
 * so the conversation survives closing and reopening. The loaded component is held in state rather
 * than rendered through a lazy boundary: a lazy boundary suspends on first mount, and React holds a
 * suspended reveal back for about 300ms, which delayed the window opening.
 */
const loadChatbotWindow = loadOnce(() =>
  import("./ChatbotWindow").then((module) => module.ChatbotWindow)
);

export default function Chatbot() {
  const [isOpen, setIsOpen] = useState(false);
  const [ChatbotWindow, setChatbotWindow] = useState(null);
  const openerRef = useRef(null);
  const shouldReduceMotion = !!useReducedMotion();
  const pathname = usePathname();
  const avoidsMobileBottomBar = pathname === "/pilgrimage";
  const preloadWindow = () => {
    loadChatbotWindow().then(
      (loadedWindow) => setChatbotWindow(() => loadedWindow),
      // Without a connection there is no window, so the button comes back to be pressed again.
      () => setIsOpen(false)
    );
  };
  const openChat = () => {
    preloadWindow();
    setIsOpen(true);
  };
  const closeChat = () => setIsOpen(false);

  return (
    <>
      <m.button
        animate={{
          opacity: isOpen ? 0 : 1,
          transform: isOpen || shouldReduceMotion ? "none" : "translate3d(0, 0, 0) scale(1)",
        }}
        aria-controls="citius-concierge-dialog"
        aria-expanded={isOpen}
        aria-label="Open Citius Concierge chat"
        className={`safe-area-fixed-corner group fixed z-50 inline-flex min-h-14 items-center gap-3 rounded-full bg-public-night p-2 text-white shadow-[0_18px_44px_-14px_color-mix(in_oklch,var(--color-public-night)_70%,transparent)] ring-1 ring-white/10 transition-[background-color,box-shadow,transform] duration-200 ease-out fine-hover:hover:-translate-y-0.5 fine-hover:hover:bg-public-blue focus-visible:outline-3 focus-visible:outline-public-orange focus-visible:outline-offset-3 motion-reduce:transition-none motion-reduce:fine-hover:hover:translate-y-0 sm:pr-5 ${
          avoidsMobileBottomBar ? "mobile-bottom-bar-offset" : ""
        } ${isOpen ? "pointer-events-none" : ""}`}
        initial={{
          opacity: 0,
          transform: shouldReduceMotion ? "none" : "translate3d(0, 8px, 0) scale(0.98)",
        }}
        onClick={openChat}
        onFocus={preloadWindow}
        onPointerDown={preloadWindow}
        onPointerEnter={preloadWindow}
        ref={openerRef}
        tabIndex={isOpen ? -1 : undefined}
        transition={{ duration: shouldReduceMotion ? 0 : 0.2, ease: PUBLIC_EASE_OUT }}
      >
        <span className="grid size-10 place-items-center">
          <MessageCircle aria-hidden="true" className="size-5" strokeWidth={2} />
        </span>
        <span className="-ml-1 hidden font-semibold text-sm sm:block">Ask Concierge</span>
      </m.button>

      {ChatbotWindow ? (
        <ChatbotWindow
          avoidsMobileBottomBar={avoidsMobileBottomBar}
          isOpen={isOpen}
          onClose={closeChat}
          openerRef={openerRef}
        />
      ) : null}
    </>
  );
}
