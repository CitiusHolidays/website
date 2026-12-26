import {
  CircleUserRound,
  ClipboardCheck,
  FileText,
  Folder,
  House,
  Inbox,
  type LucideIcon,
  Luggage,
  Plane,
  Settings2,
  WalletCards,
} from "lucide-react";
import type { ReactNode } from "react";

const areaIcon = (Icon: LucideIcon) => (
  <Icon aria-hidden="true" className="shrink-0" size={20} strokeWidth={1.75} />
);

/** Keyed by the area's group label in PORTAL_NAV_GROUPS. */
const AREA_ICONS = new Map<string, ReactNode>([
  ["Overview", areaIcon(House)],
  ["Enquiries", areaIcon(Inbox)],
  ["Proposals", areaIcon(FileText)],
  ["Job Cards", areaIcon(ClipboardCheck)],
  ["Ticketing", areaIcon(Plane)],
  ["Operations", areaIcon(Luggage)],
  ["Finance", areaIcon(WalletCards)],
  ["Me", areaIcon(CircleUserRound)],
  ["Administration", areaIcon(Settings2)],
]);
const OTHER_AREA_ICON = areaIcon(Folder);

export function PortalNavAreaIcon({ areaId }: { areaId: string }) {
  return AREA_ICONS.get(areaId) ?? OTHER_AREA_ICON;
}
