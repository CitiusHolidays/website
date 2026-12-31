// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { ChevronLeft, ChevronRight, Loader2, MoreHorizontal, X } from "lucide-react";
import Link from "next/link";
import {
  type MouseEventHandler,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import type { lateCodeHelp } from "@/components/portal/useLateCode";
import { Button } from "@/components/ui/application-button";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { useRecordFrame } from "./recordDrawerContext";

export interface RecordAction {
  /** Destructive actions sit last, apart from the others, and are never the main button. */
  danger?: boolean;
  id: string;
  label: string;
  /** Return the promise of a command to show that it is running. */
  onSelect: () => Promise<void> | void;
  /** One of the record's commands is running: nothing else may start. */
  pending?: boolean;
  /** Shown while the command runs, for example "Submitting…". */
  pendingLabel?: string;
  /** What a screen reader says instead, for a label that is cut short. */
  spoken?: string;
}

/** An action that is an address, for example a drafted email: a link, as it is in the row. */
export interface RecordLinkAction {
  danger?: never;
  href: string;
  id: string;
  label: string;
}

export type RecordMenuAction = RecordAction | RecordLinkAction;

/**
 * A command can take away the button that ran it; the browser then drops the focus. When `change`
 * differs from the last time, focus that is lost goes back to the drawer.
 */
function useFocusAfterCommand(change: string) {
  const frame = useRecordFrame();
  const keepFocus = useEffectEvent(() => frame?.keepFocus());
  const last = useRef(change);
  useEffect(() => {
    if (last.current !== change) {
      last.current = change;
      keepFocus();
    }
  }, [change]);
}

/** Looks switched off while a command runs, as `disabled` does. */
const RUNNING = "aria-disabled:cursor-not-allowed aria-disabled:opacity-60";

const MAIN_BUTTON = "portal-primary-btn portal-record-main @md:flex-none flex-1";

const SECOND_BUTTON = "portal-small-btn @md:flex-none flex-1";

/**
 * The one main button of a record, or the outlined one beside it. While a command runs it takes no press
 * but keeps the focus, so a window the command opens has a button to come from and go back to.
 */
export function RecordActionButton({
  action,
  second = false,
}: {
  action: RecordAction;
  second?: boolean;
}) {
  const [started, setPending] = useState(false);
  const pending = started || Boolean(action.pending);
  useFocusAfterCommand(String(pending));
  const run = () => {
    setPending(true);
    Promise.resolve(action.onSelect())
      .catch(() => undefined)
      .finally(() => setPending(false));
  };
  return (
    <Button
      aria-busy={pending || undefined}
      className={`${second ? SECOND_BUTTON : MAIN_BUTTON} ${RUNNING}`}
      data-testid={second ? undefined : "portal-record-main-action"}
      disabled={pending}
      focusableWhenDisabled
      onClick={run}
      type="button"
    >
      {pending ? <Loader2 aria-hidden="true" className="animate-spin" size={15} /> : null}
      {pending ? (action.pendingLabel ?? action.label) : action.label}
    </Button>
  );
}

const MENU_ITEM_CLASS =
  "flex min-h-10 w-full items-center rounded-lg px-3 py-2 text-left font-medium text-sm transition-[background-color] duration-150 data-[highlighted]:bg-brand-light pointer-coarse:min-h-11";

function RecordMenu({ actions, label }: { actions: RecordMenuAction[]; label: string }) {
  const [open, setOpen] = useState(false);
  const ordered = [
    ...actions.filter((action) => !action.danger),
    ...actions.filter((action) => action.danger),
  ];
  return (
    <PortalActionMenu
      aria-label={`More actions for ${label}`}
      contentClassName="flex w-max min-w-52 flex-col gap-0.5 p-1.5"
      fitContent
      onOpenChange={setOpen}
      open={open}
      trigger={(props) => (
        <button
          {...props}
          aria-label={`More actions for ${label}`}
          className="portal-record-icon-btn border border-brand-border"
          type="button"
        >
          <MoreHorizontal aria-hidden="true" size={16} />
        </button>
      )}
    >
      {ordered.map((action) =>
        "href" in action ? (
          <a className={`${MENU_ITEM_CLASS} text-brand-dark`} href={action.href} key={action.id}>
            {action.label}
          </a>
        ) : (
          <button
            aria-label={action.spoken}
            className={`${MENU_ITEM_CLASS} disabled:opacity-50 ${action.danger ? "portal-record-menu-danger" : "text-brand-dark"}`}
            disabled={action.pending}
            key={action.id}
            onClick={action.onSelect}
            type="button"
          >
            {action.label}
          </button>
        )
      )}
    </PortalActionMenu>
  );
}

function RecordFrameControls({ noun }: { noun: string }) {
  const frame = useRecordFrame();
  if (!frame) {
    return null;
  }
  const { close, goNext, goPrevious, position } = frame;
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {position ? (
        <>
          <span className="mr-1 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
            {position}
          </span>
          <Button
            aria-label={`Previous ${noun}`}
            className="portal-record-icon-btn"
            data-record-step="previous"
            disabled={!goPrevious}
            onClick={goPrevious ?? undefined}
            type="button"
          >
            <ChevronLeft aria-hidden="true" size={18} />
          </Button>
          <Button
            aria-label={`Next ${noun}`}
            className="portal-record-icon-btn"
            data-record-step="next"
            disabled={!goNext}
            onClick={goNext ?? undefined}
            type="button"
          >
            <ChevronRight aria-hidden="true" size={18} />
          </Button>
        </>
      ) : null}
      <Button
        aria-label={`Close ${noun}`}
        className="portal-record-icon-btn"
        onClick={close}
        type="button"
      >
        <X aria-hidden="true" size={18} />
      </Button>
    </div>
  );
}

interface RecordHeaderProps {
  actions?: RecordMenuAction[];
  /** The list this record belongs to, for example "Queries". */
  area: string;
  /** Links the area. Leave out inside the drawer, where the list is already beside it. */
  areaHref?: string;
  code: string;
  /** For example "edited 2 h ago". */
  edited?: ReactNode;
  main?: RecordAction | null;
  /** One record in lower case, for example "query". Names the controls. */
  noun: string;
  /** For a page that can go back to the list instead of opening it again. */
  onAreaClick?: MouseEventHandler<HTMLAnchorElement>;
  /** Holds the place of the buttons while the record loads, so its name stays still when they come. */
  reserved?: "menu" | "menu and main";
  /** A second command beside the main one, outlined. */
  second?: RecordAction | null;
  /** The record's StatusBadge. */
  state?: ReactNode;
  /** The record this page is a part of: a step between the list and the part's own name. */
  trail?: { href: string; label: string; onClick?: MouseEventHandler<HTMLAnchorElement> };
}

/** Empty boxes of the buttons' own size. */
function ReservedButtons({ main }: { main: boolean }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="portal-record-icon-btn invisible border"
        data-testid="portal-record-reserved"
      />
      {main ? (
        <span
          aria-hidden="true"
          className={`${MAIN_BUTTON} invisible`}
          data-testid="portal-record-reserved-main"
        />
      ) : null}
    </>
  );
}

/** The way back: the list, then the record this is a part of, then its own name. */
function RecordCrumbs({
  area,
  areaHref,
  code,
  onAreaClick,
  trail,
}: Pick<RecordHeaderProps, "area" | "areaHref" | "code" | "onAreaClick" | "trail">) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1 text-[length:var(--portal-meta-size)]">
        {/* A phone has room for one step back, and that is the record. */}
        {/* The list's name gives way before the record's; as a link it stays wide enough to press. */}
        <li
          className={`shrink-[99999] text-brand-muted ${areaHref ? "min-w-11" : "min-w-5"} ${trail ? "@max-md:hidden" : ""}`}
        >
          {areaHref ? (
            <Link
              className="flex min-h-11 items-center hover:text-citius-blue hover:underline"
              href={areaHref}
              onClick={onAreaClick}
              prefetch={false}
            >
              <span className="truncate">{area}</span>
            </Link>
          ) : (
            <span className="block truncate">{area}</span>
          )}
        </li>
        <ChevronRight
          aria-hidden="true"
          className={`shrink-0 text-brand-muted ${trail ? "@max-md:hidden" : ""}`}
          size={14}
        />
        {trail ? (
          <>
            <li className="shrink-0 text-brand-muted tabular-nums">
              <a
                className="flex min-h-11 items-center hover:text-citius-blue hover:underline"
                href={trail.href}
                onClick={trail.onClick}
              >
                {trail.label}
              </a>
            </li>
            <ChevronRight aria-hidden="true" className="shrink-0 text-brand-muted" size={14} />
          </>
        ) : null}
        <li aria-current="page" className="truncate font-medium text-brand-dark tabular-nums">
          {code}
        </li>
      </ol>
    </nav>
  );
}

/** On a phone the main button takes a line of its own; a menu alone stays beside the state. */
function RecordButtons({
  actions,
  code,
  main,
  reserved,
  second,
}: Pick<RecordHeaderProps, "code" | "main" | "reserved" | "second"> & {
  actions: RecordMenuAction[];
}) {
  const mainLine = Boolean(main || second) || reserved === "menu and main";
  return (
    <div
      className={`flex items-center gap-2 ${mainLine ? "@md:ml-auto @md:w-auto w-full" : "ml-auto"}`}
    >
      {actions.length > 0 ? <RecordMenu actions={actions} label={code} /> : null}
      {second ? <RecordActionButton action={second} key={second.id} second /> : null}
      {main ? <RecordActionButton action={main} key={main.id} /> : null}
      {reserved ? <ReservedButtons main={mainLine} /> : null}
    </div>
  );
}

/** Breadcrumb and drawer controls, then state, last edit and the one main button. */
export function RecordHeader({
  actions = [],
  area,
  areaHref,
  code,
  edited,
  main,
  noun,
  onAreaClick,
  reserved,
  second,
  state,
  trail,
}: RecordHeaderProps) {
  const facts = Boolean(state || edited);
  const buttons = Boolean(main || second || reserved) || actions.length > 0;
  useFocusAfterCommand(`${main?.id} ${actions.length > 0}`);
  return (
    <header className="@container shrink-0 border-brand-border border-b bg-white">
      {/* One row where there is room for it, as on a record's own page. */}
      <div className="@3xl:flex @3xl:items-center">
        <div className="flex @3xl:min-h-15 min-h-12 min-w-0 @3xl:flex-1 items-center justify-between gap-3 pr-2 pl-4 sm:pl-6">
          <RecordCrumbs
            area={area}
            areaHref={areaHref}
            code={code}
            onAreaClick={onAreaClick}
            trail={trail}
          />
          <RecordFrameControls noun={noun} />
        </div>
        {facts || buttons ? (
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 @3xl:pb-0 pb-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-2 text-[length:var(--portal-meta-size)] text-brand-muted">
              {state}
              {edited ? <span className="truncate">{edited}</span> : null}
            </div>
            <RecordButtons
              actions={actions}
              code={code}
              main={main}
              reserved={reserved}
              second={second}
            />
          </div>
        ) : null}
      </div>
    </header>
  );
}

/** Holds the head of a record that has the whole page: edge to edge, and in view while it scrolls. */
export function RecordPageHead({ children }: { children: ReactNode }) {
  return (
    <div
      className={`top-[var(--portal-chrome-height)] -mx-4 -mt-4 sm:-mx-6 sm:-mt-6 lg:-mt-5 ${PORTAL_Z.toolbar} lg:sticky`}
    >
      {children}
    </div>
  );
}

/** The scrolling part of the document. */
export function RecordBody({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-6 pb-[max(2.5rem,var(--safe-area-inset-bottom))] [scrollbar-gutter:stable] sm:px-6">
      {children}
    </div>
  );
}

export interface RecordChip {
  id: string;
  label: ReactNode;
}

function RecordHeading({ children, className }: { children: ReactNode; className: string }) {
  const frame = useRecordFrame();
  const keepFocus = useEffectEvent(() => frame?.keepFocus());
  useEffect(() => keepFocus(), []);
  return (
    <h2 className={className} id={frame?.titleId} tabIndex={-1}>
      {children}
    </h2>
  );
}

/** The record's name and the few facts that identify it. */
export function RecordTitle({ chips = [], title }: { chips?: RecordChip[]; title: string }) {
  return (
    <div>
      <RecordHeading className="text-pretty font-heading font-semibold text-[length:var(--portal-record-title-size)] text-brand-dark leading-tight tracking-tight outline-none">
        {title}
      </RecordHeading>
      {chips.length > 0 ? (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <li
              className="rounded-[var(--portal-control-radius)] border border-brand-border px-2 py-0.5 text-[length:var(--portal-meta-size)] text-brand-dark tabular-nums"
              key={chip.id}
            >
              {chip.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** What the drawer shows for a record that is gone or closed to this person. */
export function RecordMissing({ area, noun }: { area: string; noun: string }) {
  return (
    <>
      <RecordHeader area={area} code="Not available" noun={noun} />
      <RecordBody>
        <RecordTitle title={`This ${noun} is not available`} />
        <p className="mt-3 max-w-prose text-brand-muted text-sm">
          It may have been deleted, or your role does not include it.
        </p>
      </RecordBody>
    </>
  );
}

/** What the drawer shows when a record's own part of the app did not download. */
export function RecordNotLoaded({
  area,
  help: { label, message, onPress },
  noun,
}: {
  area: string;
  help: ReturnType<typeof lateCodeHelp>;
  noun: string;
}) {
  return (
    <>
      <RecordHeader area={area} code="Not loaded" noun={noun} />
      <RecordBody>
        <div role="alert">
          <RecordTitle title={`This ${noun} could not be loaded`} />
          <p className="mt-3 max-w-prose text-brand-muted text-sm">{message}</p>
        </div>
        <Button className="mt-6" onClick={onPress} type="button" variant="primary">
          {label}
        </Button>
      </RecordBody>
    </>
  );
}

/** What a loaded list row already says about its record. */
export interface RecordPreview {
  code: string;
  /** Whether a StatusBadge is coming. */
  hasState?: boolean;
  /** Which buttons the record will have. */
  reserved: RecordHeaderProps["reserved"];
  title: string;
}

/**
 * A record on its way: under its own name when its row is known. It offers no action yet, but holds
 * their place, so nothing under the header moves when they come.
 */
export function RecordLoading({
  area,
  noun,
  preview,
  state,
}: {
  area: string;
  noun: string;
  preview?: RecordPreview;
  /** The record's StatusBadge, where its code is there. Without it, its place is kept. */
  state?: ReactNode;
}) {
  const hasState = preview ? preview.hasState : true;
  return (
    <>
      <RecordHeader
        area={area}
        code={preview?.code ?? "Loading…"}
        noun={noun}
        reserved={preview ? preview.reserved : "menu and main"}
        state={state ?? (hasState ? <span aria-hidden="true" className="h-5" /> : null)}
      />
      <RecordBody>
        {preview ? (
          <RecordTitle title={preview.title} />
        ) : (
          <>
            <RecordHeading className="sr-only">Loading {noun}</RecordHeading>
            <div
              aria-hidden="true"
              className="h-[calc(var(--portal-record-title-size)*1.25)] w-1/2 rounded bg-brand-light"
            />
          </>
        )}
        <RecordSkeleton />
      </RecordBody>
    </>
  );
}

const SKELETON_ROWS = ["w-2/3", "w-1/2", "w-3/5", "w-2/5"];

/** Holds the place of sections whose facts are still loading. */
function RecordSkeleton() {
  return (
    <div aria-busy="true" className="mt-8 space-y-4" data-testid="portal-record-skeleton">
      {SKELETON_ROWS.map((width) => (
        <div className={`h-4 rounded bg-brand-light ${width}`} key={width} />
      ))}
    </div>
  );
}
