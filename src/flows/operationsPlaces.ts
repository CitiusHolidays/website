import type { AppPage } from "./flowAppPage";
import type { OperationsCompany } from "./operationsCompany";
import { operationsPage, tripPage } from "./operationsPage";

export const DRAWER = '[data-testid="portal-record-drawer"]';
const LISTS = ["todo", "trips", "calendar", "hotels", "managers", "people"] as const;

/** What opens beside a trip, by its name in TRIP_PANELS, and whom or what it is about. */
const besideTrip = ({ files, ids }: OperationsCompany) =>
  ({
    add: [""],
    children: [""],
    compare: ["", ids.companionId],
    dates: [""],
    details: [""],
    doubt: [files.namesake, files.stranger, files.failed],
    group: ["new", ids.travelBatchId],
    hotel: ["new", ids.hotelId],
    passports: [""],
    person: [ids.travellerId, ids.companionId, ids.childId, ids.plainTravellerId],
    rooms: [""],
    sheets: [""],
    tickets: [""],
    tourManager: [""],
    visas: [""],
  }) satisfies Record<string, readonly (string | undefined)[]>;

/** What opens without a trip, by its name in LOOSE_PANELS. */
const withoutTrip = ({ ids, staff }: OperationsCompany) =>
  ({
    bringIn: [""],
    columns: ["people"],
    filters: ["people"],
    manager: [`profile.${ids.externalProfileId}`, "profile.new", `staff.${staff["Tour Manager"]}`],
    several: ["people"],
  }) satisfies Record<string, readonly string[]>;

interface Place {
  /** The page or the kind of panel: the name of its record. */
  kind: string;
  name: string;
  page: AppPage;
}

/** Every page of the Operations area, and every panel with something of the company's trip in it. */
export function everyPlaceOf(company: OperationsCompany, who: string): Place[] {
  const panels = (
    all: Record<string, readonly (string | undefined)[]>,
    pageOf: (kind: string, id: string | undefined) => AppPage
  ) =>
    Object.entries(all).flatMap(([kind, things]) =>
      things.map((id, index) => ({
        kind,
        name: `${kind} ${index + 1}`,
        page: pageOf(kind, id),
      }))
    );
  return [
    ...LISTS.map((page) => ({
      kind: `page ${page}`,
      name: page,
      page: operationsPage(page, who),
    })),
    { kind: "page trip", name: "trip", page: tripPage(company, who) },
    ...panels(besideTrip(company), (kind, id) => tripPage(company, who, kind, id)),
    ...panels(withoutTrip(company), (kind, id) =>
      operationsPage("people", who, [kind, id].filter(Boolean).join("."))
    ),
  ];
}
