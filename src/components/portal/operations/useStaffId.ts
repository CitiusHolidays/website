import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";

/** Who is signed in, for what this browser keeps for them alone. */
export const useStaffId = () => String(usePortalServerAccess()?.staffId ?? "");
