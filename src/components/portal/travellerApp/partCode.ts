import type { ComponentType } from "react";
import { type LateCode, lateCode } from "@/lib/portal/lateCode";
import type { TravellerAppPartId } from "./travellerAppParts";

export type PartCode = LateCode<{ default: ComponentType }>;

/** Each part's own code, loaded when its row is pointed at or it is opened, so a closed one costs nothing. */
export const PART_CODE = {
  announcements: lateCode(() => import("./parts/announcements/AnnouncementsPart")),
  checklist: lateCode(() => import("./parts/checklist/ChecklistPart")),
  contacts: lateCode(() => import("./parts/contacts/ContactsPart")),
  "day-plan": lateCode(() => import("./parts/day-plan/DayPlanPart")),
  destination: lateCode(() => import("./parts/destination/DestinationPart")),
  feedback: lateCode(() => import("./parts/feedback/FeedbackPart")),
  "hotels-flights": lateCode(() => import("./parts/hotels-flights/HotelsFlightsPart")),
  invites: lateCode(() => import("./parts/invites/InvitesPart")),
  photo: lateCode(() => import("./parts/photo/PhotoPart")),
} satisfies Record<TravellerAppPartId, PartCode>;
