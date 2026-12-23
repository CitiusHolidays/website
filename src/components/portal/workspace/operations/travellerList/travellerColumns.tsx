import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import {
  formatPassportExpiryLabel,
  getPassportExpiryInfo,
  passportExpiryTone,
} from "@/lib/portal/passportExpiry";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type {
  PortalJobCardOption,
  PortalPermissionChecker,
  PortalTravellerListRow,
  TravellersViewProps,
} from "../../portalViewTypes";
import { Badge, StatusBadge } from "../../portalWorkspaceListUi";
import { Missing } from "../../queryList/QueryCells";
import { TravellerName } from "./TravellerCells";
import { type TravellerRowMenuProps, travellerRowMenu } from "./TravellerRowMenu";
import { travellerGuardianDetails } from "./travellerGuardianDetails";

type TravellerColumn = PortalGridColumn<PortalTravellerListRow>;

const CONSENT_LABELS = new Map([
  ["granted", "Opted in"],
  ["not_recorded", "Not recorded"],
  ["withdrawn", "Withdrawn"],
]);

/** A plain fact kept behind the Columns menu. */
function hiddenColumn(
  id: string,
  label: string,
  read: (row: PortalTravellerListRow) => string | undefined,
  maxWidth?: number
): TravellerColumn {
  return {
    defaultHidden: true,
    id,
    label,
    maxWidth,
    render: (row) => read(row) || null,
    sortValue: read,
  };
}

function passportExpiryBadge(row: PortalTravellerListRow) {
  const info = getPassportExpiryInfo({
    expiryDate: row.passportExpiryDate,
    travelDate: row.travelStartDate || row.travelDate,
  });
  return <Badge label={formatPassportExpiryLabel(info)} tone={passportExpiryTone(info)} />;
}

/**
 * The Job Card names one Tour Manager. A traveller in a series may have another one, so the row says
 * where to look instead of naming the wrong person.
 */
function tourManagerColumn(jobCards: PortalJobCardOption[]): TravellerColumn {
  const jobsById = new Map(jobCards.map((job) => [String(job.id), job]));
  const nameFor = (row: PortalTravellerListRow) =>
    row.travelBatchId ? undefined : jobsById.get(row.jobCardId ?? "")?.tourManagerName?.trim();
  return {
    hideable: true,
    id: "tour-manager",
    label: "Tour Manager",
    render: (row) => {
      const name = nameFor(row);
      if (name) {
        return name;
      }
      if (row.travelBatchId) {
        return <Missing>Set by series</Missing>;
      }
      return <Missing>{jobsById.has(row.jobCardId ?? "") ? "Unassigned" : "Not loaded"}</Missing>;
    },
    width: 100,
  };
}

/** Rooming notes, hotels and dates show only to those who see them on Rooming or in the edit form. */
function seesRooming(has: PortalPermissionChecker) {
  return has(P.VIEW_OPERATIONS) || has(P.MANAGE_TRAVELLERS);
}

function roomColumn(showHotel: boolean): TravellerColumn {
  const read = (row: PortalTravellerListRow) =>
    [row.roomType, showHotel ? row.hotelAllocation?.trim() : ""].filter(Boolean).join(" · ");
  return {
    hideable: true,
    id: "room",
    label: showHotel ? "Room and hotel" : "Room",
    render: (row) => read(row) || null,
    width: showHotel ? 124 : undefined,
  };
}

/**
 * One fact to a column. What does not fit beside the panel starts hidden. A fact that is not there is
 * null: a dash in the table, and no line at all on a phone card.
 */
export function travellerColumns({
  jobCards,
  ...menu
}: Pick<TravellersViewProps, "jobCards"> & TravellerRowMenuProps): TravellerColumn[] {
  const { has } = menu;
  const rooming = seesRooming(has);
  return [
    {
      id: "name",
      kind: "identity",
      label: "Traveller",
      maxWidth: 172,
      render: (row) => <TravellerName row={row} />,
      sortValue: (row) => row.fullName,
    },
    {
      id: "job",
      label: "Job Card",
      render: (row) => row.jobCode,
      sortValue: (row) => row.jobCode,
    },
    {
      hideable: true,
      id: "tm-call",
      label: "Calling",
      render: (row) =>
        row.callingStatus ? <StatusBadge domain="calling" status={row.callingStatus} /> : null,
      sortValue: (row) => row.callingStatus || "",
    },
    {
      id: "visa",
      label: "Visa",
      render: (row) => <StatusBadge domain="visa" status={row.visaStatus} />,
      sortValue: (row) => row.visaStatus || "",
    },
    {
      hideable: true,
      id: "ticket",
      label: "Ticket",
      render: (row) => <StatusBadge domain="ticketing" status={row.ticketStatus} />,
      sortValue: (row) => row.ticketStatus || "",
    },
    roomColumn(rooming),
    ...(has(P.VIEW_TOUR_MANAGERS) ? [tourManagerColumn(jobCards)] : []),
    hiddenColumn("cell-number", "Cell number", (row) => row.contactNo),
    hiddenColumn("email", "Email", (row) => row.email, 220),
    {
      defaultHidden: true,
      id: "promotional-permission",
      label: "Promotional permission",
      render: (row) => CONSENT_LABELS.get(row.marketingConsent || "not_recorded") || "Not recorded",
    },
    {
      defaultHidden: true,
      id: "guardian",
      label: "Minor / guardian",
      render: travellerGuardianDetails,
    },
    hiddenColumn("surname", "Surname", (row) => row.surname, 160),
    hiddenColumn("given-name", "Given Name", (row) => row.givenName, 160),
    hiddenColumn(
      "travel-batch",
      "Travel in Series",
      (row) => row.travelBatchReference || row.travelBatchCode,
      200
    ),
    hiddenColumn("hub", "Hub", (row) => row.travelHub),
    hiddenColumn("gender", "Gender", (row) => row.gender),
    hiddenColumn("food", "Food", (row) => row.foodPreference),
    hiddenColumn("passport", "Passport", (row) => row.passportStatus || "Pending"),
    {
      defaultHidden: true,
      id: "passport-expiry",
      label: "Passport expiry",
      render: passportExpiryBadge,
      sortValue: (row) => row.passportExpiryDate || "",
    },
    ...(rooming
      ? [
          {
            defaultHidden: true,
            id: "travel-date",
            label: "Travel date",
            render: (row) => (row.travelDate ? formatDisplayDate(row.travelDate) : null),
            sortValue: (row) => row.travelDate || "",
          } satisfies TravellerColumn,
          hiddenColumn("notes", "Notes", (row) => row.specialRequests, 240),
        ]
      : []),
    {
      id: "action",
      kind: "action",
      label: "Action",
      render: (row) => travellerRowMenu(row, menu),
    },
  ];
}
