import { LeaveBodyLoading } from "@/components/portal/PageLoadingPanels";
import PortalWorkspace from "@/components/portal/PortalWorkspace";

export default function EmployeesOnLeavePage() {
  return <PortalWorkspace bodyLoading={<LeaveBodyLoading />} view="employees-on-leave" />;
}
