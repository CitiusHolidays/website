"use client";

import { ArrowLeft, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ComponentType, type RefObject, useEffect, useId, useRef } from "react";
import { RecordDrawer } from "@/components/portal/record/RecordDrawer";
import { Button } from "@/components/ui/application-button";
import {
  type Departure,
  dayRange,
  mayAddPassports,
  tripName,
  tripPeople,
} from "@/lib/portal/tripNeeds";
import { hasOwnKey } from "@/lib/runtimeValues";
import { lookUp } from "./lookUp";
import { OfflineNotice } from "./OfflineNotice";
import { canGoBack, openerOfPanel, type Thing, tripHref, viewHref } from "./operationsAddress";
import { useOperations } from "./operationsContext";
import { AddPersonPanel } from "./panels/AddPersonPanel";
import { BringInPanel } from "./panels/BringInPanel";
import { ChildrenPanel } from "./panels/ChildrenPanel";
import { ComparePanel } from "./panels/ComparePanel";
import { DatesPanel } from "./panels/DatesPanel";
import { DetailsPanel } from "./panels/DetailsPanel";
import { DoubtPanel } from "./panels/DoubtPanel";
import { GroupPanel } from "./panels/GroupPanel";
import { HotelPanel } from "./panels/HotelPanel";
import { LookPanel } from "./panels/LookPanel";
import { ManagerPanel } from "./panels/ManagerPanel";
import { PassportsElsewhere, PassportsPanel } from "./panels/PassportsPanel";
import { PersonPanel } from "./panels/PersonPanel";
import { PanelMessage, PanelWork, type TripPanelProps } from "./panels/panelParts";
import { RoomsPanel } from "./panels/RoomsPanel";
import { SheetsPanel } from "./panels/SheetsPanel";
import { TicketsPanel } from "./panels/TicketsPanel";
import { TourManagerPanel } from "./panels/TourManagerPanel";
import { VisasPanel } from "./panels/VisasPanel";
import { ColumnsPanel, FiltersPanel, SeveralPanel } from "./people/PeoplePanels";
import { useBesideList } from "./ToDoView";
import { TripMark } from "./TripMark";
import { useTripOf } from "./useTrip";

/** Everything that opens beside a trip, by the first word of its address. */
const TRIP_PANELS = {
  add: AddPersonPanel,
  children: ChildrenPanel,
  compare: ComparePanel,
  dates: DatesPanel,
  details: DetailsPanel,
  doubt: DoubtPanel,
  group: GroupPanel,
  hotel: HotelPanel,
  passports: PassportsPanel,
  person: PersonPanel,
  rooms: RoomsPanel,
  sheets: SheetsPanel,
  tickets: TicketsPanel,
  tourManager: TourManagerPanel,
  visas: VisasPanel,
} satisfies Record<string, ComponentType<TripPanelProps>>;
/** These read or change passports, which the server may keep from somebody who changes the rest. */
const ABOUT_PASSPORTS = new Set(["compare", "doubt", "passports"]);
/** What somebody who may only look can open: no passport words, no pictures and nothing to change. */
const LOOKING = {
  details: DetailsPanel,
  person: LookPanel,
  rooms: RoomsPanel,
  sheets: SheetsPanel,
  tickets: TicketsPanel,
  tourManager: TourManagerPanel,
} satisfies Record<string, ComponentType<TripPanelProps>>;
interface LoosePanel {
  Panel: ComponentType<{ id: string }>;
  title: string;
}
const LOOSE_PANELS = {
  bringIn: { Panel: BringInPanel, title: "Sheets" },
  columns: { Panel: ColumnsPanel, title: "Choose columns" },
  filters: { Panel: FiltersPanel, title: "Filter people" },
  manager: { Panel: ManagerPanel, title: "Tour manager" },
  several: { Panel: SeveralPanel, title: "Change several people" },
} satisfies Record<string, LoosePanel>;
const WIDE = new Set(["passports", "bringIn", "compare", "doubt", "person", "rooms", "sheets"]);

function PanelHead({
  title,
  titleId,
  trip,
  withClose,
}: {
  title: string;
  titleId?: string;
  trip?: Departure;
  withClose: boolean;
}) {
  const { back, close } = useOperations();
  return (
    <header className="ops-panel-head">
      {canGoBack() ? (
        <Button aria-label="Back" className="portal-record-icon-btn" onClick={back} type="button">
          <ArrowLeft aria-hidden="true" size={20} />
        </Button>
      ) : null}
      <h2 className="ops-panel-title" id={titleId}>
        {trip ? (
          <Link href={tripHref(trip)} prefetch={false}>
            <b>{tripName(trip)}</b>{" "}
            <span className="ops-small">
              {[trip.destination, dayRange(trip.startDate, trip.endDate), tripPeople(trip)]
                .filter(Boolean)
                .join(", ")}
            </span>
          </Link>
        ) : (
          title
        )}
      </h2>
      {withClose ? (
        <Button aria-label="Close" className="portal-record-icon-btn" onClick={close} type="button">
          <X aria-hidden="true" size={20} />
        </Button>
      ) : null}
    </header>
  );
}

interface ShownThingProps {
  /** Somebody pressed this thing. A passport opens on a press only, because each opening is recorded. */
  pressed: boolean;
  thing: Thing;
  titleId?: string;
  withClose: boolean;
}

function LooseThing({ thing, titleId, withClose }: ShownThingProps) {
  const loose = lookUp(LOOSE_PANELS, thing.kind);
  const id = [thing.trip, thing.id].filter(Boolean).join(".");
  return (
    <>
      <PanelHead title={loose?.title ?? "Operations"} titleId={titleId} withClose={withClose} />
      {loose ? (
        <loose.Panel id={id} key={thing.key} />
      ) : (
        <PanelMessage>This link does not lead anywhere any more. Go back to the trip.</PanelMessage>
      )}
    </>
  );
}

function TripThing({ pressed, thing, titleId, withClose }: ShownThingProps) {
  const { reader } = useOperations();
  const trip = useTripOf(thing.trip);
  const { kind } = thing;
  let Panel: ComponentType<TripPanelProps> | undefined;
  if (reader.canEdit) {
    Panel = hasOwnKey(TRIP_PANELS, kind) ? TRIP_PANELS[kind] : undefined;
  } else {
    Panel = hasOwnKey(LOOKING, kind) ? LOOKING[kind] : undefined;
  }
  if (trip && reader.canEdit && ABOUT_PASSPORTS.has(kind) && !mayAddPassports(trip, reader)) {
    Panel = PassportsElsewhere;
  }
  if (kind === "rooms" && !reader.seesRooming) {
    Panel = undefined;
  }
  if (!(trip && Panel)) {
    return (
      <>
        <PanelHead title="Operations" titleId={titleId} withClose={withClose} />
        {trip === undefined && Panel ? (
          <PanelMessage busy>Opening…</PanelMessage>
        ) : (
          <PanelMessage>This is not here any more, or you may not open it.</PanelMessage>
        )}
      </>
    );
  }
  return (
    <>
      <PanelHead title="" titleId={titleId} trip={trip} withClose={withClose} />
      <Panel id={thing.id} key={thing.key} pressed={pressed} trip={trip} />
    </>
  );
}

const ABOUT_MANAGERS = new Set(["manager", "tourManager"]);

function ShownThing(props: ShownThingProps) {
  const { reader } = useOperations();
  if (ABOUT_MANAGERS.has(props.thing.kind) && !reader.seesManagers) {
    return <PanelMessage>This is not here any more, or you may not open it.</PanelMessage>;
  }
  return (
    <PanelWork>
      {props.thing.kind in LOOSE_PANELS ? <LooseThing {...props} /> : <TripThing {...props} />}
    </PanelWork>
  );
}

/** The button that opened the next panel goes with its own panel. Focus moves on to what came instead. */
function useFocusOnNext(box: RefObject<HTMLElement | null>, key: string) {
  useEffect(() => {
    if (key && document.activeElement === document.body) {
      box.current?.focus({ preventScroll: true });
    }
  }, [box, key]);
}

/** To do on a wide screen: the thing stands beside its list. */
export function ThingBeside({ pressed, thing }: { pressed: boolean; thing: Thing | null }) {
  const boxRef = useRef<HTMLElement>(null);
  useFocusOnNext(boxRef, thing && pressed ? thing.key : "");
  return (
    <section aria-label="The thing you chose" className="ops-beside" ref={boxRef} tabIndex={-1}>
      {thing ? (
        <ShownThing key={thing.key} pressed={pressed} thing={thing} withClose={false} />
      ) : (
        <div className="ops-calm">
          <TripMark mark="done" />
          <h2>Nothing needs you</h2>
          <p>New work shows up here automatically.</p>
        </div>
      )}
    </section>
  );
}

/** The page takes the focus when the button that opened the panel is gone. */
function pageItself() {
  const page = document.querySelector<HTMLElement>("main");
  page?.setAttribute("tabindex", "-1");
  return page;
}

/** Everywhere else, and on a phone: the same thing in the side panel, or as a sheet. */
export function ThingPanel() {
  const { back, close, thing } = useOperations();
  const isWide = useBesideList();
  const pathname = usePathname();
  const isBeside = isWide && pathname === viewHref("todo");
  const popupRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const open = thing !== null && !isBeside;
  useFocusOnNext(popupRef, open ? thing.key : "");
  return (
    <RecordDrawer
      finalFocus={() => openerOfPanel() ?? pageItself()}
      onRequestClose={(byKey) => (byKey && canGoBack() ? back() : close())}
      open={open}
      popupRef={popupRef}
      titleId={titleId}
      wide={thing !== null && WIDE.has(thing.kind)}
    >
      {open ? <OfflineNotice /> : null}
      {open && thing ? <ShownThing pressed thing={thing} titleId={titleId} withClose /> : null}
    </RecordDrawer>
  );
}
