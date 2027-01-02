"use client";

import { api } from "@convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { usePathname, useSearchParams } from "next/navigation";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import PortalNavigationPalette from "@/components/portal/PortalNavigationPalette";
import { usePortalToast } from "@/components/portal/PortalToast";
import {
  UnsavedChangesProvider,
  useUnsavedChangesGuard,
} from "@/components/portal/PortalUnsavedChanges";
import { useActiveIndiaReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { canViewPassportScansInWorkspace } from "@/lib/portal/permissions";
import { mapMutationError } from "@/lib/portal/runMutation";
import { addDays, DAYS_AHEAD, type Departure, hasEnded, tripName } from "@/lib/portal/tripNeeds";
import { toDoList } from "@/lib/portal/tripToDo";
import { clearOldChanges } from "./manyChange";
import {
  backOne,
  closeThing,
  closeTrip,
  isOnItsWay,
  panelIsShown,
  parseThing,
  pushThing,
  pushTrip,
  replaceThing,
  thingIn,
  thingShown,
  watchPanel,
} from "./operationsAddress";
import { OperationsContext, type OperationsState } from "./operationsContext";
import { ThingPanel } from "./ThingPanel";
import { tripReaderOf } from "./tripReader";
import { useTripDrops } from "./useTripDrops";

/** Groups that left this long ago can still be on tour. */
const DAYS_BACK = 45;

const NOT_CONNECTED =
  "Google Drive is not connected. Passports cannot be added until an Admin connects it in Settings. Everything else works.";
const SWITCHED_OFF =
  "Automatic reading is switched off, so passport details are typed by hand on the person.";

function useReader() {
  const access = usePortalServerAccess();
  const readsPassports = canViewPassportScansInWorkspace(access);
  const availability = useQuery(
    api.crm.tripPassports.getAvailability,
    readsPassports ? {} : "skip"
  );
  let passportsOff = "";
  if (availability && !availability.isConnected) {
    passportsOff = NOT_CONNECTED;
  } else if (availability && !availability.isOn) {
    passportsOff = SWITCHED_OFF;
  }
  return {
    driveOff: passportsOff === NOT_CONNECTED ? NOT_CONNECTED : "",
    passportsOff,
    // Until the answer is here, pictures are taken to wait, so that nothing is called late too soon.
    reader: tripReaderOf(access, passportsOff === "", !availability?.isOn),
  };
}

/** As many as the server starts in one call. */
const COUNTED_AT_ONCE = 50;

/** The first look at a trip whose people were never counted starts the count. The answer then changes. */
function useStartCounting(trips: readonly Departure[] | undefined) {
  const countTrips = useMutation(api.crm.tripSteps.countTrips);
  const waiting = [
    ...new Set((trips ?? []).flatMap(({ counting, jobCardId }) => (counting ? [jobCardId] : []))),
  ]
    .slice(0, COUNTED_AT_ONCE)
    .join(" ");
  useEffect(() => {
    if (waiting) {
      // The next look tries again, and a trip is counted once however often it is asked for.
      countTrips({ jobCardIds: waiting.split(" ") }).catch(() => undefined);
    }
  }, [countTrips, waiting]);
}

const matches = (trip: Departure, search: string) =>
  `${tripName(trip)} ${trip.jobCode} ${trip.destination}`.toLowerCase().includes(search);

/**
 * The trips of the whole Operations area, read once: To do, Trips, Calendar and the trip page all show
 * this one answer, so changing the view never changes a count.
 */
export function OperationsProvider({ children }: { children: ReactNode }) {
  const toast = usePortalToast();
  const today = useActiveIndiaReferenceDate(true);
  const { driveOff, passportsOff, reader } = useReader();
  const [search, setSearch] = useState("");
  const [mine, setMine] = useState(false);
  const answer = useQuery(api.crm.tripSteps.listTrips, {
    from: addDays(today, -DAYS_BACK),
    to: addDays(today, DAYS_AHEAD),
    today,
    withoutDates: true,
  });
  const trips = answer?.trips.filter((trip) => !hasEnded(trip, today));
  useStartCounting(trips);
  useEffect(clearOldChanges, []);
  const words = search.trim().toLowerCase();
  const shown = (trips ?? []).filter((trip) => (!mine || trip.isMine) && matches(trip, words));
  const toDo = toDoList(shown, reader, today);
  const thing = parseThing(useSearchParams().get("thing"));
  const shownKey = thing?.key ?? "";
  useEffect(() => panelIsShown(shownKey), [shownKey]);
  useEffect(watchPanel, []);

  const openRef = useRef<((key: string) => void) | null>(null);
  const finish: OperationsState["finish"] = (
    { message = "", next = "", undo, undoneTo } = {},
    left = false
  ) => {
    if (message && undo) {
      toast.success(message, {
        label: "Undo",
        onAction: () => {
          undo()
            .then(() => {
              if (undoneTo) {
                openRef.current?.(undoneTo);
              }
            })
            .catch((error) => toast.error(mapMutationError(error, "It was not undone.")));
        },
      });
    } else if (message) {
      toast.success(message);
    }
    // Somebody who went on to another panel while this one was being saved stays there.
    if (left || thingShown() !== shownKey) {
      return;
    }
    if (next) {
      replaceThing(next, true);
    } else {
      closeThing(true);
    }
  };
  // On Back the address bar has moved already; this is the page still on screen.
  const pathname = usePathname();
  const [round, setRound] = useState(0);
  const moveRef = useRef<() => void>(closeThing);
  const guard = useUnsavedChangesGuard({
    close: () => moveRef.current(),
    // A page that was left may be kept and shown again, so what was typed goes with its form.
    discard: () => setRound((now) => now + 1),
    leaves: (to) => !isOnItsWay(shownKey) && (to.pathname !== pathname || thingIn(to) !== shownKey),
    question: {
      cancelLabel: "Stay",
      confirmLabel: "Leave",
      message: "What you typed here is not saved.",
      title: "Leave without saving what you typed?",
    },
  });
  /** Moves on once nothing typed would be lost. */
  const leave = (move: () => void) => {
    moveRef.current = move;
    if (isOnItsWay(shownKey) || guard.allowClose()) {
      move();
    }
  };
  const drops = useTripDrops();
  const open = (key: string) => leave(() => pushThing(key));
  // Undo stays on the screen while the person goes on, so it opens from where they are then.
  useEffect(() => {
    openRef.current = open;
    return () => {
      openRef.current = null;
    };
  });
  return (
    <OperationsContext
      value={{
        back: () => leave(backOne),
        chooseTrip: (key) => leave(() => (key ? pushTrip(key) : closeTrip())),
        close: () => leave(closeThing),
        driveOff,
        drops,
        finish,
        isLeft: () => false,
        mine,
        more: answer?.more ?? false,
        open,
        passportsOff,
        reader,
        search,
        setMine,
        setSearch,
        shown,
        thing,
        toDo,
        today,
        trips,
      }}
    >
      <PortalNavigationPalette>
        <UnsavedChangesProvider report={guard.report}>
          <Fragment key={round}>
            {children}
            <ThingPanel />
          </Fragment>
        </UnsavedChangesProvider>
      </PortalNavigationPalette>
    </OperationsContext>
  );
}
