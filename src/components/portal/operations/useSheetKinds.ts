import { canViewPassengerKinds } from "@convex/crm/passengerKindPolicy";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { SHEETS } from "./sheetNames";

/** The sheets the server makes for this person, by its own rule, so no button is refused. */
export function useSheets() {
  const access = usePortalServerAccess();
  return SHEETS.filter(({ kind }) => canViewPassengerKinds(access, [kind]));
}
