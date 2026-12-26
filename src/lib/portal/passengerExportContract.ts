export const PASSENGER_EXPORT_KINDS = [
  "exceptions",
  "insurance",
  "passport",
  "passenger",
  "rooming",
  "traveller",
  "visa",
] as const;

export type PassengerExportKind = (typeof PASSENGER_EXPORT_KINDS)[number];

export interface PassengerExportPassport {
  dateOfBirth?: string;
  expiryDate?: string;
  issueDate?: string;
  nationality?: string;
  number?: string;
  placeOfIssue?: string;
  sex?: string;
}

/** What the exceptions sheet knows of a guest's passport: never its number or a birth date. */
export interface PassengerExportException {
  /** Tells two guests with one passport number apart from everyone else. */
  numberHash?: string;
  problems: string[];
  status: string;
}

/** How ready a Job Card's passports are. The four groups add up to `total`. */
export interface PassengerExportPassportCounts {
  /** False when the Job Card is too large to count whole; the numbers are then only so far. */
  complete: boolean;
  correctionRequired: number;
  /** Expired, or expiring less than six months after travel; in any of the four groups. */
  expiredOrTooClose: number;
  noPassport: number;
  notChecked: number;
  total: number;
  verified: number;
}

export interface PassengerExportTicketing {
  domesticPnr?: string;
  domesticTicket?: string;
  domesticVendor?: string;
  internationalFare?: string | number;
  internationalPnr?: string;
  internationalVendor?: string;
}

export interface PassengerExportVisa {
  appointmentDate?: string;
  notes?: string;
  status?: string;
}

export interface PassengerExportRow {
  contactNo?: string;
  createdAt?: number;
  exception?: PassengerExportException;
  foodPreference?: string;
  fullName?: string;
  gender?: string;
  givenName?: string;
  guardianNames?: string[];
  hotelAllocation?: string;
  isMinor?: boolean | null;
  parentalConsentReceived?: boolean | null;
  passport?: PassengerExportPassport;
  paymentType?: string;
  roomType?: string;
  sourceDealerCode?: string;
  sourceDealerName?: string;
  sourceDescription?: string;
  sourceGroup?: string;
  sourceRowNumber?: number | null;
  sourceRsoName?: string;
  sourceSheet?: string;
  sourceSoName?: string;
  specialRequests?: string;
  surname?: string;
  ticketing?: PassengerExportTicketing;
  travelBatchCode?: string;
  travelBatchId?: string;
  travelBatchReference?: string;
  /** The guest's YYYY-MM-DD travel date; absent from source chunks stored before rows carried it. */
  travelDate?: string;
  /** The end of the trip that `travelDate` starts, or nothing when that record holds no end. */
  travelEndDate?: string;
  travelHub?: string;
  visa?: PassengerExportVisa;
  visaRequired?: boolean;
  visaStatus?: string;
  willingToGo?: string;
}

export type PassengerExportCell = string | number;
export type PassengerExportRowValues = PassengerExportCell[];
