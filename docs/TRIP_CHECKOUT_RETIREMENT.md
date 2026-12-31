# Retiring the trip-price checkout

Citius sells nothing at a list price: every client pays an agreed price, on an invoice ([Customer payments](CUSTOMER_PAYMENTS.md)). The checkout for `trips` has no page, its switch `payments.cashfree_new_order` is off by default, and nothing in `src/` calls it. This page lists what taking it out would remove, and what has to stay. Nothing here has been done.

## Would go

| Part | Where |
| --- | --- |
| Routes | `src/app/api/create-order/`, `src/app/api/verify-payment/`, and their two rows in `src/lib/observability/api-route-registry.js` |
| Booking orders at Cashfree | `createBookingOrder` and `fetchCapturedPayments` in `src/lib/cashfree/bookingOrders.ts`; `newBookingOrderId` and `readBookingOrderId` in `bookingOrderId.ts` |
| Verification | `verifyPaymentRequest` in `src/lib/paymentVerification.ts` |
| Convex functions | `bookings.prepareCheckout`, `bookings.createPendingBooking`, `bookings.getMyPaymentOrder`, and their entries in `convex/_exportSurface.ts`, `convex/publicReturnContracts.ts` and `convex/capabilityInventory.test.ts` |
| The order step | `prepareCashfreeNewOrderBoundary` and `executeCashfreeNewOrderOrchestration` in `convex/crm/lib/majorCapabilityPreparation.ts`, and the `cashfree_new_order` recipe of the Production Test Lab |
| The switch | `payments.cashfree_new_order`. Move the key to the retired ones, as was done for the switches of the provider before Cashfree, so that past change sets stay readable |

## Has to stay, and why

| Part | Who needs it |
| --- | --- |
| `getPaymentMutationSecret` in `src/lib/paymentVerification.ts` | Staff links, customer payments and the webhook. Move it before the file goes |
| `refundsByPayment` in `src/lib/cashfree/bookingOrders.ts` | Customer payments: it tells a refund that is back from one that was only started |
| `isBookingOrderId`, and the booking half of the webhook | A payment or refund can still arrive for a booking already made. It can go once no booking could be refunded any more: Cashfree refunds within six months of a payment |
| `bookings`, `bookingPaymentEvents`, `bookingInvoices` and their readers | Bookings from the old site: the Account shows them, and they are kept eight years ([Data retention](DATA_RETENTION.md)) |
| `trips` with `priceInr` and `priceUsd` | `bookings.tripId` points there, and the Account shows the trip of an old booking. `trips.getActiveTrips` has no page either and could go |
| `payments.cashfree_payment_links`, the Cashfree settings and `PAYMENT_MUTATION_SECRET` | Links and customer payments |

## Before it is done

1. On Production, count `bookings` with `paymentProvider: "cashfree"`. With the switch never on there are none, and the booking half of the webhook can go in the same change.
2. Take the routes out first and the Convex functions in a later deploy, so that a server of the version before never calls a function that is gone.
