"use client";

import { Minus, Trash2 } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import { ControlledDialog, ControlledDialogTitle } from "@/components/ui/application-dialog";
import { SecurityTokens } from "@/lib/ai/securityTokens";
import { PUBLIC_EASE_OUT } from "@/lib/publicInteractionMotion";
import { PlusIcon, useAnimatedIconTrigger, XIcon } from "./AnimatedLucideIcons";
import { ChatbotComposer } from "./ChatbotComposer";
import {
  ChatbotAnnouncement,
  ChatbotMessageList,
  ChatbotSkyWash,
  ChatbotSuggestions,
} from "./ChatbotMessages";
import { ConciergeContactHandoff } from "./ConciergeContactHandoff";
import TurnstileWidget from "./TurnstileWidget";
import { useChatbotConversation } from "./useChatbotConversation";
import { useFollowBottom } from "./useFollowBottom";

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";

function HeaderAction({ children, iconRef, label, onClick, reference }) {
  const iconTrigger = useAnimatedIconTrigger(iconRef);
  return (
    <button
      aria-label={label}
      className="inline-flex size-10 items-center justify-center rounded-full text-public-muted transition-colors duration-150 ease-out fine-hover:hover:bg-public-ink/5 fine-hover:hover:text-public-ink focus-visible:outline-2 focus-visible:outline-public-blue focus-visible:outline-offset-2"
      onClick={onClick}
      ref={reference}
      title={label}
      type="button"
      {...iconTrigger}
    >
      {children}
    </button>
  );
}

function ChatbotPanelHeader({
  closeButtonRef,
  messages,
  isMinimized,
  onClear,
  onToggleMinimize,
  onClose,
}) {
  const closeIconRef = useRef(null);
  const expandIconRef = useRef(null);
  return (
    <header className="flex flex-shrink-0 items-center justify-between gap-3 px-3 py-2">
      <ControlledDialogTitle className="min-w-0 truncate pl-2 font-heading font-semibold text-[15px] text-public-ink tracking-[-0.01em]">
        Citius Concierge
      </ControlledDialogTitle>
      <div className="flex shrink-0 items-center gap-0.5">
        {messages.length > 0 ? (
          <HeaderAction label="Clear conversation" onClick={onClear}>
            <Trash2 aria-hidden="true" className="size-4" />
          </HeaderAction>
        ) : null}
        <HeaderAction
          iconRef={expandIconRef}
          label={isMinimized ? "Expand chat" : "Minimize chat"}
          onClick={onToggleMinimize}
        >
          {isMinimized ? (
            <PlusIcon aria-hidden="true" ref={expandIconRef} size={16} />
          ) : (
            <Minus aria-hidden="true" className="size-4" />
          )}
        </HeaderAction>
        <HeaderAction
          iconRef={closeIconRef}
          label="Close chat"
          onClick={onClose}
          reference={closeButtonRef}
        >
          <XIcon aria-hidden="true" ref={closeIconRef} size={16} />
        </HeaderAction>
      </div>
    </header>
  );
}

function chatPanelHeightClass(isMinimized, avoidsMobileBottomBar) {
  if (isMinimized) {
    return "h-[72px]";
  }
  if (avoidsMobileBottomBar) {
    return "safe-area-mobile-bottom-bar-panel";
  }
  return "h-[min(680px,calc(100dvh-1rem))]";
}

export function ChatbotWindow({ avoidsMobileBottomBar = false, isOpen, onClose, openerRef }) {
  const [isMinimized, setIsMinimized] = useState(false);
  const [turnstileGeneration, setTurnstileGeneration] = useState(0);
  const shouldReduceMotion = !!useReducedMotion();
  const closeButtonRef = useRef(null);
  const announcedTerminalKeys = useRef(new Set());
  // Taking a token asks the widget for the next one, so a question never waits for the check.
  const [securityTokens] = useState(
    () => new SecurityTokens(() => setTurnstileGeneration((current) => current + 1))
  );
  const keepSecurityToken = (token) => securityTokens.put(token);
  const clearSecurityToken = () => securityTokens.clear();
  const {
    answerAgain,
    messages,
    input,
    isLoading,
    inputRows,
    errorMessage,
    cancelActiveRequest,
    clearConversation,
    handleInputChange,
    handleSubmit,
    setInput,
  } = useChatbotConversation({
    takeSecurityToken: TURNSTILE_SITE_KEY ? (signal) => securityTokens.take(signal) : undefined,
    turnstileRequired: Boolean(TURNSTILE_SITE_KEY),
  });

  const { attach, follow, handleScroll } = useFollowBottom(messages);
  const submitQuestion = (event) => {
    // Enter does nothing while an answer is under way, so it must not move someone who is reading.
    if (input.trim() && !isLoading) {
      follow();
    }
    handleSubmit(event);
  };
  const askAgain = () => {
    follow();
    answerAgain();
  };

  // An answer under way carries on, so it is there when the window is opened again. The security
  // token stays too: the answer needs it if the line drops, and the check is gone with the window.
  const handleOpenChange = (nextOpen) => {
    if (!nextOpen) {
      onClose();
    }
  };
  const toggleMinimized = () => setIsMinimized((current) => !current);
  const handleClear = () => {
    announcedTerminalKeys.current.clear();
    clearConversation();
  };

  return (
    <ControlledDialog
      backdropClassName="pointer-events-auto fixed inset-0 bg-public-night/10 sm:bg-transparent"
      initialFocus={closeButtonRef}
      onOpenChange={handleOpenChange}
      open={isOpen}
      popupClassName={`safe-area-fixed-panel pointer-events-auto fixed isolate z-50 flex w-[calc(100vw-1rem)] max-w-[440px] origin-bottom-right flex-col overflow-hidden rounded-[28px] bg-public-paper shadow-[0_40px_90px_-30px_color-mix(in_oklch,var(--color-public-night)_55%,transparent),0_0_0_1px_color-mix(in_oklch,var(--color-public-ink)_9%,transparent)] transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-[starting-style]:opacity-0 data-[starting-style]:[transform:translateY(12px)_scale(0.98)] data-[ending-style]:opacity-0 data-[ending-style]:[transform:translateY(12px)_scale(0.98)] motion-reduce:data-[starting-style]:[transform:none] motion-reduce:data-[ending-style]:[transform:none] ${
        avoidsMobileBottomBar ? "mobile-bottom-bar-offset" : ""
      } ${chatPanelHeightClass(isMinimized, avoidsMobileBottomBar)}`}
      popupFinalFocus={openerRef}
      popupRender={
        <m.div
          animate={{ opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" }}
          id="citius-concierge-dialog"
          initial={{
            opacity: 0,
            transform: shouldReduceMotion ? "none" : "translate3d(0, 10px, 0) scale(0.98)",
          }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.2, ease: PUBLIC_EASE_OUT }}
        />
      }
      triggerless
      viewportClassName="pointer-events-none fixed inset-0 z-50"
    >
      {messages.length === 0 && !isMinimized ? <ChatbotSkyWash /> : null}
      <ChatbotPanelHeader
        closeButtonRef={closeButtonRef}
        isMinimized={isMinimized}
        messages={messages}
        onClear={handleClear}
        onClose={onClose}
        onToggleMinimize={toggleMinimized}
      />

      <ChatbotAnnouncement
        announcedTerminalKeys={announcedTerminalKeys}
        errorMessage={errorMessage}
        isActive={isOpen && !isMinimized}
        isLoading={isLoading}
        messages={messages}
      />

      {isMinimized ? null : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain"
            onScroll={handleScroll}
            ref={attach}
          >
            <div
              className={
                messages.length === 0 ? "flex min-h-full flex-col" : "px-4 pt-2 pb-6 sm:px-5"
              }
            >
              {messages.length === 0 ? <ChatbotSuggestions onSelectPrompt={setInput} /> : null}
              <ChatbotMessageList
                errorMessage={errorMessage}
                isLoading={isLoading}
                messages={messages}
                onAnswerAgain={askAgain}
              />
            </div>
          </div>

          <ConciergeContactHandoff />
          {TURNSTILE_SITE_KEY ? (
            <div className="pointer-events-auto absolute inset-x-2 bottom-20 z-10 flex justify-center">
              <TurnstileWidget
                appearance="interaction-only"
                key={turnstileGeneration}
                onError={clearSecurityToken}
                onExpire={clearSecurityToken}
                onVerify={keepSecurityToken}
                siteKey={TURNSTILE_SITE_KEY}
              />
            </div>
          ) : null}
          <ChatbotComposer
            input={input}
            inputRows={inputRows}
            isLoading={isLoading}
            onCancel={cancelActiveRequest}
            onInputChange={handleInputChange}
            onSubmit={submitQuestion}
          />
        </div>
      )}
    </ControlledDialog>
  );
}
