import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";

export default function DestinationPagesLoading() {
  return <ListLoadingPanel columnCount={6} note phoneControls={false} title="Destination pages" />;
}
