# PNR issued-seat recount

> Status: source only. Nothing in this note has run on any deployment.

Until December 2026, deleting an Issued ticket, or a traveller who had one, left its seat in
`pnrs.issuedSeats`. New deletes free the seat, but numbers already stored stay too high, and no
screen can correct them. `convex/crm/pnrSeatRecount.ts` sets each one to the number of Issued
tickets on its PNR. It changes nothing else: not `totalSeats`, not a ticket or traveller.

No cron or deploy starts it. Its two entry points are internal and answer with numbers only:

- `countWrongSeats`: the dry run. It only reads.
- `repairWrongSeats`: refuses without the exact words below, then repairs and counts again. Running
  it twice is safe, also while staff work.

The rule that a PNR never has more Issued tickets than Total Seats
(`convex/crm/pnrSeatRules.ts`) counts the tickets themselves, so a stored number that is too high
does not stop staff from issuing a ticket.

## Steps

Name the exact deployment first. Production needs the owner's yes for each step.

1. Deploy the revision that frees the seat on a delete. A recount before that goes stale again.
2. Take a Convex backup.
3. Count, and show the numbers to the owner:

   ```bash
   bunx convex run --prod crm/pnrSeatRecount:countWrongSeats '{}'
   ```

   `wrongPnrs` is how many PNRs will change. `seatsTooMany` comes from the deletes. `seatsTooFew`
   has another cause, such as a sheet imported again over a ticket that was no longer Issued.

4. Repair:

   ```bash
   bunx convex run --prod crm/pnrSeatRecount:repairWrongSeats '{"confirm": "recount the issued seats"}'
   ```

   Good: under `after`, `wrongPnrs` is 0.
5. The Ticket Dashboard totals follow through the usual metric sync, within minutes.

To undo it, restore the backup. The old numbers are not kept anywhere else.
