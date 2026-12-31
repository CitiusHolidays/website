import { TripsLoading } from "./OperationsFrame";

/** Before the area's own code is here: the strip and the lines at the size they will have. */
export function OperationsLoading() {
  return (
    <div className="ops">
      <div className="ops-strip" />
      <TripsLoading />
    </div>
  );
}
