import { PageLoadingPanel, RoomCountBodyLoading } from "@/components/portal/PageLoadingPanels";

export default function HotelsLoading() {
  return (
    <PageLoadingPanel longTitle title="Hotel / Rooming List">
      <RoomCountBodyLoading />
    </PageLoadingPanel>
  );
}
