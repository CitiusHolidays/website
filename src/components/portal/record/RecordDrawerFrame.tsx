"use client";

import { useSearchParams } from "next/navigation";
import {
  Fragment,
  type ReactNode,
  Suspense,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  UnsavedChangesProvider,
  useUnsavedChangesGuard,
} from "@/components/portal/PortalUnsavedChanges";
import { panelIsOpen, showRecordInPanel, subscribePanelLayers } from "@/lib/portal/panelLayers";
import {
  closeRecordLink,
  followRouterAddress,
  leavesOpenRecord,
  noteShownRecord,
  openRecordLink,
  parseRecordLinkKey,
  type RecordKind,
  type RecordLink,
  recordLinkKey,
  recordLinkSnapshot,
  subscribeRecordLink,
} from "@/lib/portal/recordLink";
import { RecordDrawer } from "./RecordDrawer";
import {
  RecordDrawerContext,
  type RecordFrameApi,
  RecordFrameContext,
} from "./recordDrawerContext";
import { recordNoun } from "./recordNames";

const EMPTY_ORDER: readonly string[] = [];
const noAddressOnServer = () => "";
const noPanelOnServer = () => false;
/** Each section being edited drops its own text; closing the record would move through history. */
const leaveToSections = () => undefined;

/** A press of Enter or Space arrives as a click with no pointer behind it. */
function openedByKeyboard() {
  const { event } = window;
  return !(event instanceof MouseEvent) || event.detail === 0;
}

function openerFor(id: string) {
  const openers = document.querySelectorAll<HTMLElement>("[data-record-opener]");
  return (
    Array.from(openers).find(
      (opener) => opener.dataset.recordOpener === id && opener.getClientRects().length > 0
    ) ?? null
  );
}

/** Where the open record sits among the rows it was opened from, or among the page's loaded rows. */
function placeInList(
  id: string | undefined,
  openedFrom: readonly string[],
  loaded: () => readonly string[] | undefined
) {
  const ids = id && openedFrom.includes(id) ? openedFrom : (id && loaded()) || EMPTY_ORDER;
  const index = id ? ids.indexOf(id) : -1;
  return index < 0
    ? { nextId: undefined, position: "", previousId: undefined }
    : {
        nextId: ids[index + 1],
        position: `${index + 1} of ${ids.length}`,
        previousId: ids[index - 1],
      };
}

/**
 * Says when the router has put another address in the bar. It draws nothing and waits by itself, so a page
 * without an address yet is not held up. The layout effect runs after the router wrote the address and
 * before the browser paints, so the record comes with the address.
 */
function RouterAddress({ onChange }: { onChange: () => void }) {
  const searchParams = useSearchParams();
  const changed = useEffectEvent(onChange);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The address bar is read; this only says when.
  useLayoutEffect(() => changed(), [searchParams]);
  return null;
}

interface RecordDrawerFrameProps {
  /** This person may use the page. */
  allowed: boolean;
  children: ReactNode;
  /** Another window is on top of the drawer. */
  covered?: boolean;
  /** The page's loaded ids in list order, for Previous and Next when the list did not pass its own. */
  listedIds: (kind: RecordKind) => readonly string[];
  /** The record's document, or null for a kind this page does not show. */
  renderRecord: (link: RecordLink) => ReactNode;
}

/**
 * Puts the record drawer beside a page's content and lets anything in it open a record. The pages of
 * the workspace share `RecordDrawerProvider`; a page that loads its own list uses this around it.
 */
export function RecordDrawerFrame({
  allowed,
  children,
  covered = false,
  listedIds,
  renderRecord,
}: RecordDrawerFrameProps) {
  const key = useSyncExternalStore(subscribeRecordLink, recordLinkSnapshot, noAddressOnServer);
  const current = parseRecordLinkKey(key);
  // The closing drawer still shows the record it held.
  const [lastKey, setLastKey] = useState(key);
  if (key && key !== lastKey) {
    setLastKey(key);
  }
  const shown = current ?? parseRecordLinkKey(lastKey);
  const [order, setOrder] = useState<readonly string[]>(EMPTY_ORDER);
  const [instant, setInstant] = useState(true);

  const popupRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const afterDiscardRef = useRef<() => void>(closeRecordLink);
  const [busySources] = useState(() => new Set<string>());
  const [reportBusy] = useState(() => (source: string, busy: boolean) => {
    if (busy) {
      busySources.add(source);
    } else {
      busySources.delete(source);
    }
  });
  const guard = useUnsavedChangesGuard({
    busy: () => busySources.size > 0,
    close: () => afterDiscardRef.current(),
    discard: leaveToSections,
    leaves: leavesOpenRecord,
    popupRef,
  });

  /**
   * Runs a move away from the open record, once nothing typed there would be lost. A closed record was
   * let go of already, though it is still drawn while the drawer leaves.
   */
  const leave = (move: () => void) => {
    afterDiscardRef.current = move;
    if (!current || guard.allowClose()) {
      move();
    }
  };

  useEffect(() => noteShownRecord(key), [key]);

  // Stepping keeps focus on the arrow that was pressed. Anything else goes to the drawer itself, which
  // is named by the record, so the next Tab reaches its first control.
  const stepRef = useRef<"next" | "previous" | null>(null);
  const focusDrawer = () => popupRef.current?.focus({ preventScroll: true });
  const keepFocus = () => {
    const popup = popupRef.current;
    const { activeElement } = document;
    if (activeElement === document.body || activeElement === popup) {
      const arrow = popup?.querySelector<HTMLElement>(
        `[data-record-step="${stepRef.current}"]:not(:disabled)`
      );
      (arrow ?? popup)?.focus({ preventScroll: true });
    }
  };

  // Choosing another row while the drawer is open leaves focus on that row; bring it to the record.
  const bringFocus = useRef(false);
  useEffect(() => {
    if (key && bringFocus.current) {
      popupRef.current?.focus({ preventScroll: true });
    }
    bringFocus.current = false;
  }, [key]);

  /** A link outside the list opened this record: it gets the focus, and gives it back to the link. */
  const followAddress = () => {
    const next = recordLinkSnapshot();
    if (next !== key && next) {
      const opener = document.activeElement;
      openerRef.current = opener instanceof HTMLElement ? opener : null;
      bringFocus.current = Boolean(key);
      stepRef.current = null;
    }
    followRouterAddress();
  };

  const openRecord = (link: RecordLink, options?: { order?: readonly string[] }) => {
    if (recordLinkKey(link) === key) {
      focusDrawer();
      return;
    }
    const opener = document.activeElement;
    const byKeyboard = openedByKeyboard();
    leave(() => {
      openerRef.current = opener instanceof HTMLElement ? opener : null;
      bringFocus.current = Boolean(key);
      stepRef.current = null;
      setInstant(byKeyboard);
      setOrder(options?.order ?? EMPTY_ORDER);
      openRecordLink(link);
    });
  };

  const record = shown ? renderRecord(shown) : null;
  const { nextId, position, previousId } = placeInList(shown?.id, order, () =>
    shown ? listedIds(shown.kind) : undefined
  );
  const titleId = useId();
  const open = Boolean(current) && allowed && record !== null;
  const noun = open && current ? recordNoun(current.kind) : "";
  useEffect(() => (noun ? showRecordInPanel(noun) : undefined), [noun]);
  const underPanel = useSyncExternalStore(subscribePanelLayers, panelIsOpen, noPanelOnServer);
  const stepTo = (id: string, direction: "next" | "previous") => {
    leave(() => {
      if (shown) {
        stepRef.current = direction;
        openRecordLink({ id, kind: shown.kind });
      }
    });
  };
  const close = () => leave(closeRecordLink);
  const frame: RecordFrameApi = {
    close,
    goNext: nextId ? () => stepTo(nextId, "next") : null,
    goPrevious: previousId ? () => stepTo(previousId, "previous") : null,
    keepFocus,
    position,
    reportBusy,
    titleId,
  };
  const finalFocus = () => {
    if (shown) {
      const row = openerFor(shown.id);
      if (row) {
        return row;
      }
    }
    return openerRef.current?.isConnected
      ? openerRef.current
      : document.querySelector<HTMLElement>("main");
  };

  return (
    <RecordDrawerContext value={{ current, openRecord }}>
      {children}
      <Suspense fallback={null}>
        <RouterAddress onChange={followAddress} />
      </Suspense>
      <RecordDrawer
        covered={covered || underPanel}
        finalFocus={finalFocus}
        instant={instant}
        onRequestClose={() => close()}
        open={open}
        popupRef={popupRef}
        titleId={titleId}
      >
        {shown && record !== null ? (
          <RecordFrameContext value={frame}>
            <UnsavedChangesProvider report={guard.report}>
              <Fragment key={recordLinkKey(shown)}>{record}</Fragment>
            </UnsavedChangesProvider>
          </RecordFrameContext>
        ) : null}
      </RecordDrawer>
    </RecordDrawerContext>
  );
}
