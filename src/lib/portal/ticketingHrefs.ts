/** The ticketing lists, narrowed to one Job Card and, by name, to one of its travellers. */

const listHref = (view: string, jobCardId: string, name?: string) =>
  `/portal/${view}?${new URLSearchParams({ jc: jobCardId, ...(name && { q: name }) })}`;

export const travellerTicketsHref = (jobCardId: string, name?: string) =>
  listHref("tickets", jobCardId, name);
export const travellerSeatsHref = (jobCardId: string, name?: string) =>
  listHref("seat-allocation", jobCardId, name);
/** Where the flight of a booking is chosen. */
export const jobPnrsHref = (jobCardId: string) =>
  `/portal/flights?${new URLSearchParams({ jc: jobCardId, tab: "pnrs" })}`;
