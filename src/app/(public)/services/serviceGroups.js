import { PUBLIC_SERVICES } from "@/data/publicServices";

/**
 * How the Services page groups the public service list. Every service appears in exactly one
 * group, in the order listed here; `serviceGroups.test.js` keeps this in step with the data.
 */
const GROUP_IDS = [
  {
    id: "events",
    serviceIds: ["mice", "event-management", "branding", "celebrity-management", "sporting-events"],
    title: "Events",
  },
  {
    id: "trips",
    serviceIds: ["international-travel", "domestic-travel", "spiritual-trails"],
    title: "Trips",
  },
  {
    id: "support",
    serviceIds: ["visa-assistance", "travel-insurance", "onsite-travel-desk"],
    title: "Paperwork and on-site help",
  },
];

const servicesById = new Map(PUBLIC_SERVICES.map((service) => [service.id, service]));

export const SERVICE_GROUPS = GROUP_IDS.map((group) => ({
  id: group.id,
  services: group.serviceIds.map((id) => servicesById.get(id)).filter(Boolean),
  title: group.title,
}));

export const GROUPED_SERVICE_IDS = GROUP_IDS.flatMap((group) => group.serviceIds);
