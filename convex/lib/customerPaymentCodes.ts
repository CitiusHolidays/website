/**
 * Every way a customer's invoice payment can be refused. The website and the app branch on the
 * code, whose meaning never changes; the words are for the customer and may be reworded.
 * docs/CUSTOMER_PAYMENTS.md says what to do about each one.
 */
export const CUSTOMER_PAYMENT_REFUSALS = {
  already_paid: {
    error: "This payment has been received. You do not need to pay it again.",
    status: 409,
  },
  invalid_request: { error: "Check the request and try again.", status: 400 },
  link_out_of_date: {
    error:
      "The payment link for this invoice needs our team's attention. Please contact us before you pay.",
    status: 409,
  },
  not_found: { error: "We could not find this invoice.", status: 404 },
  nothing_due: { error: "Nothing is due on this invoice.", status: 409 },
  origin_not_allowed: { error: "Request origin not allowed.", status: 403 },
  payment_processing: {
    error:
      "Your payment has gone through and is being added to your invoice. Please do not pay again.",
    status: 409,
  },
  payment_unconfirmed: {
    error:
      "An earlier payment page for this invoice is still being confirmed. Please try again in two minutes.",
    status: 409,
  },
  payments_off: { error: "Online payment is not available right now.", status: 503 },
  phone_required: {
    error:
      "Add your phone number with its country code to your profile, for example +91 98765 43210, then try again. The payment page needs it.",
    status: 400,
  },
  provider_refused: {
    error: "The payment page could not be opened for this amount. Please contact us.",
    status: 502,
  },
  provider_unavailable: {
    error:
      "The payment service did not answer. Nothing was charged. Please try again: it will not make a second payment.",
    status: 503,
  },
  request_used: {
    error: "This payment page is closed. Please start the payment again.",
    status: 409,
  },
  signed_out: { error: "Sign in again to continue.", status: 401 },
  too_many_tries: {
    error: "Too many payment pages were opened for this invoice. Please contact us.",
    status: 429,
  },
  unavailable: { error: "Something went wrong. Please try again shortly.", status: 503 },
} as const;

export type CustomerPaymentCode = keyof typeof CUSTOMER_PAYMENT_REFUSALS;
