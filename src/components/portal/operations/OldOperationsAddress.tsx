"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import { hasPermission } from "@/lib/portal/permissions";
import { tripThing } from "@/lib/portal/tripNeeds";
import { lookUp } from "./lookUp";
import { TripsLoading } from "./OperationsFrame";
import { viewHref } from "./operationsAddress";
import { changePeopleView } from "./people/peopleState";
import { shownPeopleHref } from "./people/shownPeople";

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
  const mayLook = hasPermission(usePortalServerAccess(), PORTAL_PERMISSIONS.VIEW_TRAVELLERS);
  const known = useNewAddress(page, mayLook ? search : NOTHING_ASKED);
  // The new page says so to somebody who may not see trips; asking for the record would only fail.
  const figure = shownPeopleHref(page, new URLSearchParams(search));
  const next = known === NOW.travellers && figure ? figure : known;
  useEffect(() => {
    if (next && next === figure) {
      // An earlier filter would leave out some of the people the figure counts.
      changePeopleView("people", { filters: {}, search: "" });
    }
    if (next) {
      router.replace(next);
    }
  }, [figure, next, router]);
  return <TripsLoading movesOn />;
}
