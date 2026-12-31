export type PublicOfficeSurface = "contact" | "footer";

export interface PublicOffice {
  address: Record<PublicOfficeSurface, string>;
  city: "Bengaluru" | "Kolkata" | "Mumbai";
  dialPhone: string;
  displayPhone: string;
  id: "bengaluru" | "kolkata" | "mumbai";
}

const PUBLIC_OFFICES = {
  bengaluru: {
    address: {
      contact:
        "Pachie's 3rd Floor, Building Number: 982, 3rd Cross Road, Kalyan Nagar, Bengaluru 560043",
      footer:
        "Pachie's 3rd Floor\nBuilding Number: 982\n3rd Cross Road\nKalyan Nagar\nBengaluru 560043",
    },
    city: "Bengaluru",
    dialPhone: "+919900814292",
    displayPhone: "+91 99008 14292",
    id: "bengaluru",
  },
  kolkata: {
    address: {
      contact:
        "207, The Chambers, 1865, Rajdanga Main Rd, Rajdanga, Kasba, Kolkata, West Bengal 700107",
      footer: "207, The Chambers, 1865 Rajdanga\nMain Road Kolkata, West\nBengal 700107",
    },
    city: "Kolkata",
    dialPhone: "+919831082929",
    displayPhone: "+91 98310 82929",
    id: "kolkata",
  },
  mumbai: {
    address: {
      contact: "810, Capittal Tree, Pokhran Road No 2, Thane West 400606",
      footer: "810, Capittal Tree\nPokhran Road No 2\nThane West 400606",
    },
    city: "Mumbai",
    dialPhone: "+919920993259",
    displayPhone: "+91 9920993259",
    id: "mumbai",
  },
} as const satisfies Record<PublicOffice["id"], PublicOffice>;

const PUBLIC_OFFICE_ORDER = {
  contact: ["kolkata", "mumbai", "bengaluru"],
  footer: ["mumbai", "bengaluru", "kolkata"],
} as const satisfies Record<PublicOfficeSurface, readonly PublicOffice["id"][]>;

export function getPublicOffices(surface: PublicOfficeSurface): readonly PublicOffice[] {
  return PUBLIC_OFFICE_ORDER[surface].map((officeId) => PUBLIC_OFFICES[officeId]);
}
