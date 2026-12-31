import { OperationsTrip } from "@/components/portal/operations/OperationsPages";

export default async function OperationsTripPage({
  params,
}: {
  params: Promise<{ jobCardId: string }>;
}) {
  const { jobCardId } = await params;
  return <OperationsTrip jobCardId={jobCardId} />;
}
