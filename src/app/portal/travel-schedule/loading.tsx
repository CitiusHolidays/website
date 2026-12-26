import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";

export default function TravelScheduleLoading() {
  return (
    <ListLoadingPanel columnCount={5} phoneControls={false} title="Travel schedule" viewSwitch />
  );
}
