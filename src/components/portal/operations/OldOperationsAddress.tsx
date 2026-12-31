"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import { canViewPassportScansInWorkspace, hasPermission } from "@/lib/portal/permissions";
import { tripThing } from "@/lib/portal/tripNeeds";
import { lookUp } from "./lookUp";
import { TripsLoading } from "./OperationsFrame";
import { viewHref } from "./operationsAddress";
import { allowedFilters, changePeopleView, NOT_READY, NOT_SETTLED } from "./people/peopleState";

type OldPage = "external" | "hotels" | "managers" | "passport" | "travellers" | "visa";

/** The page that has the same work now, for an address that names no record. */
const NOW = {
  external: viewHref("managers"),
  hotels: viewHref("hotels"),
  managers: viewHref("managers"),
  passport: viewHref("people"),
  travellers: viewHref("people"),
  visa: viewHref("people"),
} satisfies Record<OldPage, string>;

/** What the record forms of the old addresses are now. */
const KIND_OF = {
  hotel: "hotel",
  passport: "person",
  rooming: "person",
  tourManager: "tourManager",
  traveller: "person",
  visa: "visa",
} satisfies Record<string, "hotel" | "person" | "tourManager" | "visa">;

/** What a figure of the home page counts, as a filter of the people here. */
const SHOWN = {
  detailsMissing: { details: "Something missing" },
  pending: { visa: NOT_SETTLED },
  visaNotReady: { visa: NOT_READY },
  withoutHotel: { room: "No room" },
  withoutPassport: { passport: "Missing" },
  withoutTourManager: { lead: "None yet" },
} satisfies Record<string, Record<string, string>>;

const NOTHING_ASKED = new URLSearchParams();

const RIGHT_TO = {
  hotel: PORTAL_PERMISSIONS.VIEW_OPERATIONS,
  person: PORTAL_PERMISSIONS.VIEW_TRAVELLERS,
  tourManager: PORTAL_PERMISSIONS.VIEW_TOUR_MANAGERS,
  visa: PORTAL_PERMISSIONS.VIEW_VISA,
} as const;

interface Place {
  id: string;
  jobCardId: Id<"jobCards">;
  kind: string;
  travelBatchId: Id<"travelBatches"> | "" | null;
}

/** The trip of the record an old address opens. Undefined while it is looked up, null when it is gone. */
function useRecordPlace(open: string, id: string): Place | null | undefined {
  const access = usePortalServerAccess();
  const asked = id ? lookUp(KIND_OF, open) : undefined;
  // Without the right to a record only its page opens, as a link to a record that is gone does.
  const kind = asked && hasPermission(access, RIGHT_TO[asked]) ? asked : null;
  const idFor = (wanted: typeof kind) => (kind === wanted ? id : "");
  const [personId, visaRecordId, hotelId, tourManagerId] = [
    idFor("person"),
    idFor("visa"),
    idFor("hotel"),
    idFor("tourManager"),
  ];
  const person = useQuery(
    api.crm.travellers.getListRow,
    personId ? { travellerId: personId } : "skip"
  );
  const visa = useQuery(api.crm.visa.getListRow, visaRecordId ? { visaRecordId } : "skip");
  const hotel = useQuery(api.crm.ops.getHotelListRow, hotelId ? { hotelId } : "skip");
  const manager = useQuery(
    api.crm.ops.getTourManagerListRow,
    tourManagerId ? { tourManagerId } : "skip"
  );
  if (!kind) {
    return null;
  }
  const found = {
    hotel: hotel && { ...hotel, kind: "hotel" },
    person: person && { ...person, kind: "person" },
    tourManager: manager && placeOfManager(manager),
    visa: visa && { ...visa, id: visa.travellerId, kind: "person" },
  } satisfies Record<typeof kind, Place | null | undefined>;
  return found[kind];
}

/** An outside tour manager without a trip has no trip to open. */
const placeOfManager = ({
  jobCardId,
  travelBatchId,
}: {
  jobCardId?: Id<"jobCards"> | null;
  travelBatchId: Place["travelBatchId"];
}): Place | null => (jobCardId ? { id: "", jobCardId, kind: "tourManager", travelBatchId } : null);

/** Where an old address goes now. Undefined while its record is looked up. */
function useNewAddress(page: OldPage, search: Pick<URLSearchParams, "get">) {
  const open = search.get("open") ?? "";
  const id = search.get("id") ?? "";
  const jobCard = search.get("jc") ?? "";
  const place = useRecordPlace(open, id === "new" ? "" : id);
  if (open === "externalTourManager" && id) {
    return `${NOW.managers}?thing=manager.profile.${id}`;
  }
  if (place) {
    const trip = { jobCardId: place.jobCardId, travelBatchId: place.travelBatchId || null };
    return `${viewHref("trip")}/${place.jobCardId}?thing=${tripThing(place.kind, trip, place.id)}`;
  }
  if (place === undefined) {
    return;
  }
  return jobCard ? `${viewHref("trip")}/${jobCard}` : NOW[page];
}

/** An old bookmark, bell or link of the pages before the Operations area: goes on to the same work there. */
export function OldOperationsAddress({ page }: { page: OldPage }) {
  const router = useRouter();
  const search = useSearchParams();
  const access = usePortalServerAccess();
  const mayLook = hasPermission(access, PORTAL_PERMISSIONS.VIEW_TRAVELLERS);
  // The new page says so to somebody who may not see trips; asking for the record would only fail.
  const next = useNewAddress(page, mayLook ? search : NOTHING_ASKED);
  const shows = search.get("f_show") ?? "";
  useEffect(() => {
    const filters = lookUp(SHOWN, shows);
    const allowed = allowedFilters({
      readsPassports: canViewPassportScansInWorkspace(access),
      seesManagers: hasPermission(access, PORTAL_PERMISSIONS.VIEW_TOUR_MANAGERS),
    });
    // A filter somebody may not see would leave out people without saying why.
    if (next === NOW.travellers && filters && allowed.some(({ id }) => id in filters)) {
      changePeopleView("people", { filters });
    }
    if (next) {
      router.replace(next);
    }
  }, [access, next, router, shows]);
  return <TripsLoading movesOn />;
}
