import { formatDisplayDate } from "@/lib/formatDate";
import type { PortalTravellerListRow } from "../../portalViewTypes";
import { Badge } from "../../portalWorkspaceListUi";

/**
 * The name, and on a minor the consent still owed: that stops a trip, so it stays in the table while
 * the guardian column is hidden.
 */
export function TravellerName({ row }: { row: PortalTravellerListRow }) {
  return (
    <span className="block leading-[1.125rem]">
      <span className="block font-medium md:truncate" title={row.fullName}>
        {row.fullName}
      </span>
      {row.isMinor ? (
        <span className="block font-normal text-[length:var(--portal-meta-size)] text-brand-muted">
          Minor, consent {row.parentalConsent ? "received" : "pending"}
        </span>
      ) : null}
    </span>
  );
}

function ParentalConsentBadge({ row }: { row: PortalTravellerListRow }) {
  const consent = row.parentalConsent;
  if (!consent) {
    return (
      <Badge label="Consent pending" meaning="Parental consent not yet received" tone="amber" />
    );
  }
  return (
    <Badge
      label="Consent received"
      meaning={`Parental consent recorded by ${consent.recordedByName} on ${formatDisplayDate(consent.receivedAt)}`}
      tone="green"
    />
  );
}

function joinNames(people: Array<{ fullName: string }>) {
  return people.map((person) => person.fullName).join(", ");
}

/** A minor with the guardians linked, and whether their consent is in. */
export function MinorGuardianLines({ row }: { row: PortalTravellerListRow }) {
  const guardians = row.guardians ?? [];
  const unmatched = row.guardianSheetReferences ?? [];
  let guardianText = "No guardian linked";
  if (guardians.length > 0) {
    guardianText = `${guardians.length === 1 ? "Guardian" : "Guardians"}: ${joinNames(guardians)}`;
  }
  return (
    <div className="min-w-40 space-y-1 text-[length:var(--portal-meta-size)]">
      <Badge label="Minor" meaning="Under 18 on the trip start date" tone="gray" />
      {guardians.length > 0 || unmatched.length === 0 ? (
        <div className={guardians.length > 0 ? "" : "text-portal-attention"}>{guardianText}</div>
      ) : null}
      {unmatched.length > 0 ? (
        <div className="text-portal-attention">
          Sheet guardian not matched: {unmatched.join(", ")}
        </div>
      ) : null}
      <ParentalConsentBadge row={row} />
    </div>
  );
}
