"use client";

import { Sparkles } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { PUBLIC_EASE_OUT } from "@/lib/publicInteractionMotion";
import { CompassIcon, useAnimatedIconTrigger } from "./AnimatedLucideIcons";

/**
 * The chat window carries the conversation client and the Markdown renderer, which is most of the
 * public site's script. Nothing on a page needs it until someone reaches for the launcher, so it
 * loads on the first sign of intent (pointer over, focus, or press) and then stays mounted, closed,
 * so the conversation survives closing and reopening. The loaded component is held in state rather
 * than rendered through a lazy boundary: a lazy boundary suspends on first mount, and React holds a
 * suspended reveal back for about 300ms, which delayed the window opening.
 */
let chatbotWindowRequest = null;
const loadChatbotWindow = () => {
  chatbotWindowRequest ??= import("./ChatbotWindow").then((module) => module.ChatbotWindow);
  return chatbotWindowRequest;
};

export default function Chatbot() {
  const [isOpen, setIsOpen] = useState(false);
  const [ChatbotWindow, setChatbotWindow] = useState(null);
  const compassIconRef = useRef(null);
  const openerRef = useRef(null);
  const compassIconTrigger = useAnimatedIconTrigger(compassIconRef);
  const shouldReduceMotion = !!useReducedMotion();
  const pathname = usePathname();
  const avoidsMobileBottomBar = pathname === "/pilgrimage";
  const preloadWindow = () => {
    loadChatbotWindow().then((loadedWindow) => setChatbotWindow(() => loadedWindow));
  };
  const openChat = () => {
    preloadWindow();
    setIsOpen(true);
  };
  const closeChat = () => setIsOpen(false);
  const handleFocus = (event) => {
    preloadWindow();
    compassIconTrigger.onFocus(event);
  };
  const handlePointerEnter = (event) => {
    preloadWindow();
    compassIconTrigger.onPointerEnter(event);
  };

  return (
    <>
      <m.button
        animate={{
          opacity: isOpen ? 0 : 1,
          transform: isOpen || shouldReduceMotion ? "none" : "translate3d(0, 0, 0) scale(1)",
        }}
        aria-controls="citius-concierge-dialog"
        aria-expanded={isOpen}
        aria-label="Open Citius Concierge"
        className={`safe-area-fixed-corner group fixed z-50 inline-flex min-h-14 items-center gap-3 rounded-full bg-[#0e2238] p-2 text-white shadow-[0_16px_50px_rgba(14,34,56,0.28)] transition-[background-color,box-shadow,transform] hover:-translate-y-0.5 hover:bg-[#163b5f] hover:shadow-[0_20px_60px_rgba(14,34,56,0.34)] focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:outline-offset-4 motion-reduce:hover:translate-y-0 sm:pr-5 ${
          avoidsMobileBottomBar ? "mobile-bottom-bar-offset" : ""
        } ${isOpen ? "pointer-events-none" : ""}`}
        initial={{
          opacity: 0,
          transform: shouldReduceMotion ? "none" : "translate3d(0, 8px, 0) scale(0.98)",
        }}
        onBlur={compassIconTrigger.onBlur}
        onClick={openChat}
        onFocus={handleFocus}
        onPointerDown={preloadWindow}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={compassIconTrigger.onPointerLeave}
        ref={openerRef}
        tabIndex={isOpen ? -1 : undefined}
        transition={{ duration: shouldReduceMotion ? 0 : 0.2, ease: PUBLIC_EASE_OUT }}
      >
        <span className="relative flex size-10 items-center justify-center rounded-full bg-white/10">
          <CompassIcon aria-hidden="true" ref={compassIconRef} size={20} />
          <Sparkles
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 size-3 text-[#e8c987]"
          />
        </span>
        <span className="hidden font-semibold text-sm sm:block">Plan with Concierge</span>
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
