import PortalWorkspace from "@/components/portal/PortalWorkspace";
import { PipelineBodyLoading } from "@/components/portal/pipeline/PipelineLoadingPanel";

export default function PortalPipelinePage() {
  return <PortalWorkspace bodyLoading={<PipelineBodyLoading />} view="pipeline" />;
}
