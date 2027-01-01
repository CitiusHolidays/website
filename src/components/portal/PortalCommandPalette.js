"use client";

import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { commandPalette, searchIntent } from "@/components/portal/commandWindows";
import { usePortalConfirmActive } from "@/components/portal/PortalConfirmDialog";
import { usePortalChrome } from "@/components/portal/portalChromeState";
import { lateCodeHelp, useLateCode } from "@/components/portal/useLateCode";
import { useLayoutCommands } from "@/components/portal/useLayoutCommands";
import { usePortalOverlayFrame } from "@/components/portal/usePortalOverlayFrame";
import { Button } from "@/components/ui/application-button";
import {
  ControlledDialog,
  ControlledDialogClose,
  ControlledDialogTitle,
} from "@/components/ui/application-dialog";
import { isPanelInFront, openLayer } from "@/lib/portal/pageLeave";
import { useOpenTable } from "@/lib/portal/tableLayout";

const NO_LAYOUTS = [];
/** A form's panel and a record's, which the search opens over. */
const SIDE_PANEL = ".portal-record-drawer";
const NOTHING_PICKED = { byPointer: false, id: null };

function stopWheelPropagation(event) {
  event.stopPropagation();
}

/** What the window shows instead of commands when their code did not download. */
function CommandsNotLoaded({ help: { label, message, onPress } }) {
  return (
    <div className="px-5 py-10 text-center" role="alert">
      <p className="font-semibold text-brand-dark text-sm">Search could not be loaded</p>
      <p className="mt-1 text-brand-muted text-xs leading-5">{message}</p>
      <Button className="portal-small-btn mt-3" onClick={onPress} type="button">
        {label}
      </Button>
    </div>
  );
}

/**
 * The text box and its results. The box belongs to the page and stays the same element when the
 * results' code (`late`) arrives, so focus, caret and a word under composition are never handed over.
 */
function CommandSearch({ layouts, late, onClose, onSaveView, workspace }) {
  const { code: results, outdated, status } = late;
  const router = useRouter();
  const inputRef = useRef(null);
  const listId = useId();
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState(NOTHING_PICKED);
  // Opened before the results were there, the window keeps the height it waited with until the next letter.
  const [keepsHeight, setKeepsHeight] = useState(!results);
  const enteredEarlyRef = useRef(false);
  const commands = results?.commandsFor({ layouts, onSaveView, term, workspace }) ?? [];
  const active = commands.find((command) => command.id === picked.id) ?? commands[0];
  const optionId = (command) => `${listId}-${command.id}`;

  // React draws within the press that opens the window, so the next key already lands here.
  useLayoutEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const run = (command, newTab = false) => {
    onClose();
    results.runCommand(command, { navigate: (href) => router.push(href), newTab });
  };
  const runEntered = useEffectEvent(() => {
    if (enteredEarlyRef.current && active) {
      run(active);
    }
    enteredEarlyRef.current = false;
  });
  useEffect(() => {
    if (results) {
      runEntered();
    }
  }, [results]);

  const handleChange = (event) => {
    setTerm(event.target.value);
    setPicked(NOTHING_PICKED);
    setKeepsHeight(!results);
    enteredEarlyRef.current = false;
  };
  const handleKeyDown = (event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (active) {
        run(active, event.metaKey || event.ctrlKey);
      } else if (status === "waiting" && term.trim()) {
        enteredEarlyRef.current = true;
      }
      return;
    }
    const next = results?.commandForKey(event, commands, active);
    if (next) {
      event.preventDefault();
      setPicked({ byPointer: false, id: next.id });
    }
  };
  const help = lateCodeHelp(commandPalette, outdated);
  // The pressed button goes away with the failure, so the box takes the focus back first.
  const handleHelp = () => {
    enteredEarlyRef.current = false;
    inputRef.current?.focus();
    help.onPress();
  };
  const CommandList = results?.CommandList;

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-brand-border/80 border-b px-3 py-2">
        <Search aria-hidden className="shrink-0 text-brand-muted" size={16} />
        <input
          aria-activedescendant={active ? optionId(active) : undefined}
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={true}
          aria-label="Search portal commands"
          autoComplete="off"
          autoCorrect="off"
          className="min-w-0 flex-1 bg-transparent py-2 font-sans text-brand-dark text-sm outline-none placeholder:text-brand-muted/70"
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          placeholder="Search commands…"
          ref={inputRef}
          role="combobox"
          spellCheck={false}
          type="text"
          value={term}
        />
        <ControlledDialogClose
          aria-label="Close"
          className="portal-press grid size-8 shrink-0 place-items-center rounded-lg text-brand-muted hover:bg-brand-light hover:text-brand-dark"
          type="button"
        >
          <X size={16} />
        </ControlledDialogClose>
      </div>
      {status === "failed" ? (
        <CommandsNotLoaded help={{ ...help, onPress: handleHelp }} />
      ) : (
        <div
          aria-busy={!results}
          aria-label="Suggestions"
          className={`portal-command-scroll p-2 ${keepsHeight ? "h-128" : ""}`}
          id={listId}
          onWheel={stopWheelPropagation}
          role="listbox"
          tabIndex={-1}
        >
          {CommandList ? (
            <CommandList
              active={active}
              commands={commands}
              onPick={(command) => setPicked({ byPointer: true, id: command.id })}
              onRun={run}
              optionId={optionId}
              scrollToActive={!picked.byPointer}
            />
          ) : (
            <p className="px-3 py-6 text-center font-sans text-brand-muted text-sm">Loading…</p>
          )}
        </div>
      )}
    </>
  );
}

function TableCommandSearch({ table, ...search }) {
  return <CommandSearch {...search} layouts={useLayoutCommands(table)} />;
}

/** Opens at once on ⌘K or the page's search button, also before the results' code is there. */
export function PortalCommandPaletteRoot({ workspace, onSaveView, children }) {
  const { setCommandSearch } = usePortalChrome();
  const [open, setOpen] = useState(false);
  const [timesOpened, setTimesOpened] = useState(0);
  const originRef = useRef(null);
  const openTable = useOpenTable();
  const isAsked = usePortalConfirmActive();
  const late = useLateCode(commandPalette, open);
  const { backdropStyle, frameStyle, panelStyle } = usePortalOverlayFrame({ open });

  const openPalette = () => {
    originRef.current = document.activeElement;
    setTimesOpened((times) => times + 1);
    setOpen(true);
  };
  const closePalette = () => setOpen(false);
  useEffect(() => (open ? openLayer({ back: () => setOpen(false) }).remove : undefined), [open]);
  const popupRef = useRef(null);
  // A panel takes the focus for its first field a moment after it opens. When the search came in between,
  // it lies over that field and keeps the focus, and the field gets it as the search closes.
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const keepFocus = ({ target }) => {
      if (target.closest?.(SIDE_PANEL)) {
        originRef.current = target;
        popupRef.current?.querySelector("input")?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("focusin", keepFocus);
    return () => document.removeEventListener("focusin", keepFocus);
  }, [open]);
  // A page that is left may be kept and shown again. Its search goes with the visit.
  useEffect(() => () => setOpen(false), []);
  const focusOrigin = () => {
    const origin = originRef.current;
    return origin?.isConnected && origin !== document.body ? origin : false;
  };

  const openFromPage = useEffectEvent(openPalette);
  useEffect(() => {
    setCommandSearch({ intent: searchIntent, open: () => openFromPage() });
    return () => setCommandSearch(null);
  }, [setCommandSearch]);

  const onKeyDown = useEffectEvent((event) => {
    if (event.key === "Meta" || event.key === "Control") {
      searchIntent.onFocus();
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (open) {
        closePalette();
      } else if (isPanelInFront() && !isAsked) {
        // A question and a file preview lie over the search: behind them it would take what is typed.
        openPalette();
      }
    }
  });
  useEffect(() => {
    const handleKeyDown = (event) => onKeyDown(event);
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const search = { late, onClose: closePalette, onSaveView, workspace };
  return (
    <>
      {children}
      <ControlledDialog
        backdropClassName="portal-command-backdrop"
        backdropStyle={backdropStyle}
        onOpenChange={setOpen}
        open={open}
        panelClassName="portal-command-panel"
        panelStyle={panelStyle}
        popupClassName="material-floating portal-command-surface pointer-events-auto mx-auto w-full max-w-xl overflow-hidden rounded-xl border border-brand-border/80 bg-white/95 shadow-portal backdrop-blur-xl"
        popupFinalFocus={focusOrigin}
        popupRef={popupRef}
        viewportClassName="portal-command-overlay"
        viewportStyle={frameStyle}
      >
        <ControlledDialogTitle className="sr-only">Command palette</ControlledDialogTitle>
        {openTable ? (
          <TableCommandSearch key={timesOpened} table={openTable} {...search} />
        ) : (
          <CommandSearch key={timesOpened} layouts={NO_LAYOUTS} {...search} />
        )}
      </ControlledDialog>
    </>
  );
}
