# Booking provider ids

A booking keeps the order id and payment id its payment provider gave it. Both columns were named after the first provider, Razorpay. They are moving to neutral names in three releases. The first is built; nothing has been run on a deployment.

| Now | Before |
| --- | --- |
| `providerOrderId`, index `by_providerOrderId` | `razorpayOrderId`, index `by_razorpayOrderId` |
| `providerPaymentId`, index `by_providerPaymentId` | `razorpayPaymentId`, index `by_razorpayPaymentId` |
| nothing | `razorpaySignature`, only on rows of that provider. No code reads it |

## Release 1: both names (this code)

- Every write goes to both names, the import of old rows included.
- A read takes the new name and falls back to the old. A lookup tries the new index, then the old one.
- `convex/lib/bookingProviderIds.ts` is the only place that does either. Use it instead of naming a column.
- The eight-year rule keeps both and clears the signature ([Data retention](DATA_RETENTION.md)).

The new columns and indexes are optional additions, so the deploy needs no migration first.

### The backfill

It copies the ids of older rows to the new names, 100 bookings at a time, and then reads every booking once more and counts what is left. It changes only the two new columns, and not `updatedAt`. It keeps its place in `dataMigrationRegistry` under `booking-provider-ids-v1`, so it can stop at any point, also while payments come in.

Name the deployment each time, and get the owner's approval before running it on Production.

1. Dry run. Start with `"cursor": null`, pass each answer's `cursor` to the next call until it is `null`, and add up `wouldChange`:

   `bunx convex run bookingProviderIdBackfill:preview '{"cursor": null, "secret": "<MIGRATION_SECRET>"}'`

2. Copy and count. Repeat until `status` is `verified`. That means `left` is 0:

   `bunx convex run bookingProviderIdBackfill:backfill '{"secret": "<MIGRATION_SECRET>"}'`

3. `failed` means that the count found bookings left, for example because code that writes only the old names ran in between. Call it again and it starts over.

### Going back

Once a booking holds `providerOrderId` or `providerPaymentId`, the older schema no longer accepts the data. Any write to a booking adds them, and so does the backfill, with every switch off. Undo this release with a new commit that keeps the two schema fields and their indexes, never by redeploying the older version. The same goes for `paymentLinks.customerEntitlementId` ([Customer payments](CUSTOMER_PAYMENTS.md#going-back)).

Such a commit may write only the old names, and then the new ones go stale. When this code comes back, run step 2 once with `"restart": true`. The old names are right wherever the two differ, until release 2.

## Release 2: only the new names (later)

Before it, all of this has to be true:

- the backfill says `verified` on that deployment, and no code that writes only the old names has run since;
- nobody will undo release 1 any more.

Then:

1. In `convex/lib/bookingProviderIds.ts`, stop writing and reading the old names. In `convex/schema.ts`, make the old two `v.optional` and drop their indexes.
2. In the same release add a backfill that sets `razorpayOrderId`, `razorpayPaymentId` and `razorpaySignature` to `undefined` on every booking, with a count of what is left. Run it. Convex refuses a schema without a column that a row still has.

## Release 3: the old columns go (later)

Once that count is 0, make `providerOrderId` and `providerPaymentId` required, and take the three old columns out of `convex/schema.ts` and `anonymiseBooking`. The import in `convex/migrations.ts` still reads the old names from export files of the first site: keep those lines, or remove the import.

## Where the old name stays

Stored rows name it, so the code has to keep reading it:

- the switches `payments.razorpay` and `payments.razorpay_new_order` in past change sets and audit events (`RETIRED_PAYMENT_CONTROL_KEYS`), and their labels in the settings screen;
- the recipe `razorpay_new_order` in past Production Test Lab runs.

Two old files carried it in their names. The docs point to them by those names, because nobody could find them in the history under others:

- `plans/002-razorpay-webhook-error-responses.md`, in [the plan map](PLAN_MAP.md) and [the old migration issues](issues/typescript-effect-migration-issues.md);
- `.scratch/razorpay-customer-account-publishing/spec.md`, in [the spec handoff examples](agents/spec-handoff.md).
