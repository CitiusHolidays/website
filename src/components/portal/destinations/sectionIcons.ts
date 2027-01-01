import {
  Bus,
  Languages,
  type LucideIcon,
  MapPin,
  Plug,
  Shirt,
  Siren,
  Stamp,
  Utensils,
  Wallet,
} from "lucide-react";
import type { GuideRow } from "./destinationWords";

type SectionKind = GuideRow["draft"]["sections"][number]["kind"];

export const VISA_ICON = Stamp;

/** The mark beside each section, for the office and on the phone alike. */
export const SECTION_ICONS = {
  dressAndCustoms: Shirt,
  emergencyNumbers: Siren,
  food: Utensils,
  gettingAround: Bus,
  money: Wallet,
  places: MapPin,
  plugsAndPhone: Plug,
  usefulWords: Languages,
} satisfies Record<SectionKind, LucideIcon>;
