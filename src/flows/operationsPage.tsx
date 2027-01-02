import type { Company } from "@convex/everyFunction/company.fixture";
import { OperationsGate } from "@/components/portal/operations/OperationsGate";
import { OperationsArea, OperationsTrip } from "@/components/portal/operations/OperationsPages";
import { OperationsProvider } from "@/components/portal/operations/OperationsProvider";
import type { OperationsPage } from "@/components/portal/operations/operationsAddress";
import type { AppPage } from "./flowAppPage";

/** The pages of the Operations area inside what their layout puts around them. */
const inTheArea = (Shown: () => React.ReactNode) => async () => ({
  default: () => (
    <OperationsGate>
      <OperationsProvider>
        <Shown />
      </OperationsProvider>
    </OperationsGate>
  ),
});

export const AREA = "/portal/operations";

export const operationsPage = (
  page: Exclude<OperationsPage, "trip">,
  who: string,
  thing = ""
): AppPage => ({
  address: `${AREA}/${page}${thing && `?thing=${thing}`}`,
  page: inTheArea(() => <OperationsArea page={page} />),
  who,
});

/** A company, as far as its trip's addresses go. */
interface WithTrip {
  ids: { jobCardId: string; travelBatchId: string | undefined };
}

/** The first group of the company's trip, or the second, or the Job Card as a whole. */
export const tripKeyOf = ({ ids }: WithTrip, batch: string | undefined = ids.travelBatchId) =>
  batch ? `${ids.jobCardId}~${batch}` : String(ids.jobCardId);

/** The other trip, which has no groups, so the whole of it has one set of dates. */
export function spareTripPage({ ids }: Company, who: string, kind: string): AppPage {
  const jobCardId = String(ids.spareJobCardId);
  return {
    address: `${AREA}/trip/${jobCardId}?thing=${kind}.${jobCardId}`,
    page: inTheArea(() => <OperationsTrip jobCardId={jobCardId} />),
    params: { jobCardId },
    who,
  };
}

/** The page of a trip with a thing open beside it: `person` and who, `rooms` and nobody. */
export function tripPage(
  company: WithTrip,
  who: string,
  kind = "",
  id: string | undefined = ""
): AppPage {
  const jobCardId = String(company.ids.jobCardId);
  const thing = [kind, tripKeyOf(company), id].filter(Boolean).join(".");
  return {
    address: `${AREA}/trip/${jobCardId}${kind && `?thing=${thing}`}`,
    page: inTheArea(() => <OperationsTrip jobCardId={jobCardId} />),
    params: { jobCardId },
    who,
  };
}
