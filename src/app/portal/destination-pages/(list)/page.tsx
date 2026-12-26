import DestinationPagesWorkspace from "@/components/portal/destinations/DestinationPagesWorkspace";
import PortalNavigationPalette from "@/components/portal/PortalNavigationPalette";

export const metadata = { title: "Destination pages | Citius Connect" };

export default function DestinationPagesPage() {
  return (
    <PortalNavigationPalette>
      <DestinationPagesWorkspace />
    </PortalNavigationPalette>
  );
}
