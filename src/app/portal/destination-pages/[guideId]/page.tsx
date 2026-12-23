import DestinationPageWorkspace from "@/components/portal/destinations/DestinationPageWorkspace";
import PortalNavigationPalette from "@/components/portal/PortalNavigationPalette";

export const metadata = { title: "Destination page | Citius Connect" };

export default async function DestinationPagePage({
  params,
}: {
  params: Promise<{ guideId: string }>;
}) {
  const { guideId } = await params;
  return (
    <PortalNavigationPalette>
      <DestinationPageWorkspace guideId={guideId} />
    </PortalNavigationPalette>
  );
}
