"use client";

import { memo, type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { DialogPresenceContext } from "@/components/portal/dialogPresence";

/** Stops taking new contents while `still` is true, so what was on screen last stays there. */
const HeldContents = memo(
  ({ children }: { children: ReactNode; still: boolean }) => children,
  (_before, now) => now.still
);

/**
 * The contents of a portal dialog. They stay as they were while the dialog closes, whatever its
 * owner clears, and every opening starts with fresh ones.
 */
export function PortalDialogContents({
  children,
  onGone,
  open,
}: {
  children: ReactNode;
  /** Runs when the contents have left the page. */
  onGone?: () => void;
  open: boolean;
}) {
  const [opening, setOpening] = useState({ count: 0, open });
  if (opening.open !== open) {
    setOpening({ count: open ? opening.count + 1 : opening.count, open });
  }
  const reportGone = useEffectEvent(() => onGone?.());
  useEffect(() => () => reportGone(), []);
  return (
    <HeldContents key={opening.count} still={!open}>
      {children}
    </HeldContents>
  );
}

interface Openings {
  count: number;
  leaving: number | null;
  openKey: string | null;
  shown: number | null;
}

function nextOpenings({ count, leaving, shown }: Openings, openKey: string | null): Openings {
  return openKey === null
    ? { count, leaving: shown, openKey, shown: null }
    : { count: count + 1, leaving: shown ?? leaving, openKey, shown: count + 1 };
}

function DialogOpening({
  children,
  id,
  leaving,
  onGone,
}: {
  children: ReactNode;
  id: number;
  leaving: boolean;
  onGone: (id: number) => void;
}) {
  const gone = () => onGone(id);
  return (
    <DialogPresenceContext value={{ gone, leaving }}>
      <HeldContents still={leaving}>{children}</HeldContents>
    </DialogPresenceContext>
  );
}

/**
 * Mounts one dialog for each opening. A closed one keeps its last props until its window has left the
 * page, beside the next one if that opens first, so no typed text, message or saving state passes from
 * one opening to another.
 *
 * `openKey` names what is open, and is null when nothing is. The dialog inside reads
 * `useDialogPresence`, closes while `leaving` is true, and hands `gone` to its `PortalDialogContents`.
 */
export function PortalDialogOpenings({
  children,
  openKey,
}: {
  children: ReactNode;
  openKey: string | null;
}) {
  const [openings, setOpenings] = useState(() =>
    nextOpenings({ count: 0, leaving: null, openKey: null, shown: null }, openKey)
  );
  if (openings.openKey !== openKey) {
    setOpenings(nextOpenings(openings, openKey));
  }
  const dropGone = (id: number) =>
    setOpenings((current) => (current.leaving === id ? { ...current, leaving: null } : current));
  const ids = [openings.leaving, openings.shown].filter((id) => id !== null);
  return (
    <>
      {ids.map((id) => (
        <DialogOpening id={id} key={id} leaving={id === openings.leaving} onGone={dropGone}>
          {children}
        </DialogOpening>
      ))}
    </>
  );
}
