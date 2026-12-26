import PortalLoadingShell from "@/components/portal/PortalLoadingShell";
import PortalAuthBoundary from "./PortalAuthBoundary";
import PortalEntry from "./PortalEntry";

// Portal auth, role permissions, CRM identity, saved views, and notifications
// resolve from request headers on every request and must stay outside use cache.
export const instant = false;

export const metadata = {
  description: "Internal Citius Holidays CRM portal.",
  title: { absolute: "Citius Connect" },
};

export default function PortalLayout({ children }) {
  return (
    <PortalEntry fallback={<PortalLoadingShell />}>
      <PortalAuthBoundary>{children}</PortalAuthBoundary>
    </PortalEntry>
  );
}
