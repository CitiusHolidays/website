# Server-secret comparison inventory

| Boundary | Credential | Comparison | Follow-up |
|---|---|---|---|
| Sanity revalidation route | `SANITY_REVALIDATE_SECRET` header | `timingSafeSecretEqual` | Canonical shared helper. |
| Cashfree API calls | `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET` | Sent as request headers to Cashfree's own host only | Next.js server only; never in Convex or the browser. `CASHFREE_ENVIRONMENT` (exactly `sandbox` or `production`) picks the host; anything else means not configured. |
| Cashfree webhook signature | `x-webhook-signature`, an HMAC keyed with `CASHFREE_CLIENT_SECRET` | Timing-safe byte comparison over the raw body in `src/lib/cashfree/webhookSignature.ts` | Signature-specific HMAC contract; do not replace with plain equality. Rotating the client secret changes both rows at once. |
| Next.js-to-Convex payment mutations | `PAYMENT_MUTATION_SECRET` | Server-only assertion in `convex/lib/paymentMutationAuth` | Keep server-to-server and never expose through public environment variables. |
| Sent.dm API calls | `SENT_DM_API_KEY` | Sent as the `x-api-key` header to Sent's own host only | Convex only; never in Next.js or the browser. |
| Sent.dm webhook signature | `webhook-signature`, an HMAC keyed with `SENT_WEBHOOK_SECRET` | `crypto.subtle.verify` over the raw body in `convex/lib/sentWebhook.ts` | Convex only. Several signatures are accepted, so Sent can rotate it. |
| AI Next.js-to-Convex runtime | `AI_RUNTIME_SECRET` | Runtime capability contract | Same rotated value in both server stores; keep separate from CMS revalidation. |
| Operational-control gateway | `OPERATIONAL_CONTROL_GATEWAY_SECRET` | Server-only capability contract | Same rotated value in Next.js and Convex; authorizes control resolution, never Admin mutation. |
| Sacred Bharat quiz events (retired; only the Convex function still reads it) | `SACRED_BHARAT_EVENT_GATEWAY_SECRET` | Server-only capability contract | Same rotated value in Next.js and Convex; browsers can reach only the bounded same-origin gateway. |

Invalid credentials always receive non-leaking responses. Missing production configuration fails closed. Secret values must not be logged, returned, or embedded in browser code.
