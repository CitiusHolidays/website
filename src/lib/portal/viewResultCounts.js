export function getViewResultCount(view, rowsByView) {
  const rows = rowsByView[view];
  return Array.isArray(rows) ? rows.length : null;
}

/**
 * Only pages with one list have a count, and only once its rows are known. Accounts Job Cards,
 * Finance, Flights, Hotels, Ticketing and Tour Managers show several tables, so no single number
 * describes them. The Pipeline board counts its own cards.
 */
export function buildViewResultCountMap(workspaceRows) {
  return {
    activity: workspaceRows.filteredActivity,
    approvals: workspaceRows.filteredApprovals,
    contracting: workspaceRows.filteredContractingQueries,
    "employees-on-leave": workspaceRows.filteredLeaves,
    expenses: workspaceRows.filteredExpenses,
    "job-cards": workspaceRows.filteredJobCards,
    passport: workspaceRows.filteredPassportTravellers,
    proposals: workspaceRows.filteredProposals,
    queries: workspaceRows.filteredQueries,
    "seat-allocation": workspaceRows.filteredSeats,
    team: workspaceRows.filteredTeam,
    tickets: workspaceRows.filteredAllTickets,
    travellers: workspaceRows.filteredTravellers,
    visa: workspaceRows.filteredVisas,
  };
}
