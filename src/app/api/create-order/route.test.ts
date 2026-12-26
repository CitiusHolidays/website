import { describe, expect, test } from "bun:test";
import type { JsonValue } from "@/lib/jsonValue";
import { isRuntimeString } from "../../../lib/runtimeValues";
import type { CreateOrderDependencies, CreateOrderOptions } from "./route";
import { handleCreateOrder } from "./route";

type DependencyOverrides = Partial<CreateOrderDependencies>;

const BOOKING_ORDER_ID = /^cit_bk_[A-Za-z0-9]{8,38}$/;

function request(body: JsonValue) {
  return new Request("http://localhost/api/create-order", {
    body: isRuntimeString(body) ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
}

const customer = {
  email: "traveller@example.com",
  id: "account_opaque",
  name: "A Traveller",
  phoneNumber: "+919999999999",
};

function preparedCheckout(user: JsonValue = customer) {
  return { totalAmount: 25_000, trip: { id: "trips_1", name: "Kailash Journey" }, user };
}

function routeOptions(overrides: DependencyOverrides = {}): CreateOrderOptions {
  const deps: CreateOrderDependencies = {
    createPendingBooking: () =>
      Promise.resolve({ booking: { id: "booking_1", status: "pending" } }),
    createProviderOrder: ({ amountMinor, currency, orderId }) =>
      Promise.resolve({ amountMinor, currency, orderId, paymentSessionId: "session_fake" }),
    ensureProfile: () => Promise.resolve({ id: "profile_1" }),
    establishIdentity: () => Promise.resolve({ status: "linked" }),
    getProviderConfig: () => ({
      clientId: "fake-client-id",
      clientSecret: "fake-client-secret",
      environment: "sandbox",
    }),
    getServerSecret: () => "server-secret",
    prepareCheckout: () => Promise.resolve(preparedCheckout()),
    resolvePaymentControl: () =>
      Promise.resolve({
        blockedBy: [],
        enabled: true,
        key: "payments.cashfree_new_order",
        reason: "standard",
      }),
    ...overrides,
  };
  return { deps, logFailure: () => undefined };
}

function validBody() {
  return { currency: "INR", travelers: 2, tripId: "kailash-journey" };
}

describe("Create-order route boundary", () => {
  test("Creates one validated provider order before the pending booking", async () => {
    const operations: [string, JsonValue][] = [];
    const response = await handleCreateOrder(
      request(validBody()),
      routeOptions({
        createPendingBooking: (args) => {
          operations.push(["booking", args]);
          return Promise.resolve({ booking: { id: "booking_1", status: "pending" } });
        },
        createProviderOrder: (input) => {
          operations.push(["provider", { ...input }]);
          return Promise.resolve({
            amountMinor: input.amountMinor,
            currency: input.currency,
            orderId: input.orderId,
            paymentSessionId: "session_fake",
          });
        },
      })
    );

    expect(response.status).toBe(200);
    const answer = await response.json();
    const orderId = expect.stringMatching(BOOKING_ORDER_ID);
    expect(answer).toEqual({
      booking: { id: "booking_1", status: "pending" },
      cashfree: {
        amount: 25_000,
        currency: "INR",
        environment: "sandbox",
        orderId,
        paymentSessionId: "session_fake",
      },
      success: true,
    });
    expect(operations).toEqual([
      [
        "provider",
        {
          amountMinor: 25_000,
          currency: "INR",
          customer: {
            email: "traveller@example.com",
            id: "account_opaque",
            name: "A Traveller",
            phone: "+919999999999",
          },
          orderId: answer.cashfree.orderId,
          tags: { travelers: "2", tripId: "trips_1", tripName: "Kailash Journey" },
        },
      ],
      [
        "booking",
        expect.objectContaining({
          amount: 25_000,
          currency: "INR",
          orderId: answer.cashfree.orderId,
          serverSecret: "server-secret",
        }),
      ],
    ]);
  });

  test("Asks for a phone number in plain words when the profile has none Cashfree can use", async () => {
    let providerCalls = 0;
    const responses = await Promise.all(
      [null, "", "call me", "98765 43210", "+91 12"].map((phoneNumber) =>
        handleCreateOrder(
          request(validBody()),
          routeOptions({
            createProviderOrder: () => {
              providerCalls += 1;
              return Promise.reject(new Error("must not be called"));
            },
            prepareCheckout: () => Promise.resolve(preparedCheckout({ ...customer, phoneNumber })),
          })
        )
      )
    );
    for (const response of responses) {
      expect(response.status).toBe(400);
    }
    expect(await responses[0]?.json()).toEqual({
      error:
        "Add your phone number with its country code to your profile, for example +91 98765 43210, then try again. The payment page needs it.",
    });
    expect(providerCalls).toBe(0);
  });

  test("Rejects malformed JSON and invalid traveler counts before dependencies", async () => {
    let calls = 0;
    const options = routeOptions({
      establishIdentity: () => {
        calls += 1;
        return Promise.resolve({ status: "linked" });
      },
    });
    const malformed = await handleCreateOrder(request("{"), options);
    const invalidCount = await handleCreateOrder(
      request({ ...validBody(), travelers: 1.5 }),
      options
    );

    expect(malformed.status).toBe(400);
    expect(invalidCount.status).toBe(400);
    expect(calls).toBe(0);
  });

  test("blocks new checkout before identity or provider work when payments are paused", async () => {
    let identityCalls = 0;
    let providerCalls = 0;
    const response = await handleCreateOrder(
      request(validBody()),
      routeOptions({
        createProviderOrder: () => {
          providerCalls += 1;
          return Promise.reject(new Error("must not be called"));
        },
        establishIdentity: () => {
          identityCalls += 1;
          return Promise.resolve({ status: "linked" });
        },
        resolvePaymentControl: () =>
          Promise.resolve({
            blockedBy: [],
            enabled: false,
            key: "payments.cashfree_new_order",
            reason: "operator_disabled",
          }),
      })
    );

    expect(response.status).toBe(503);
    expect(identityCalls).toBe(0);
    expect(providerCalls).toBe(0);
  });

  test("rechecks the payment control at the provider boundary", async () => {
    let controlChecks = 0;
    let providerCalls = 0;
    const response = await handleCreateOrder(
      request(validBody()),
      routeOptions({
        createProviderOrder: () => {
          providerCalls += 1;
          return Promise.reject(new Error("must not be called"));
        },
        resolvePaymentControl: () => {
          controlChecks += 1;
          return Promise.resolve({
            blockedBy: [],
            enabled: controlChecks === 1,
            key: "payments.cashfree_new_order",
            reason: controlChecks === 1 ? "configured_default" : "explicit_disabled",
          });
        },
      })
    );

    expect(response.status).toBe(503);
    expect(controlChecks).toBe(2);
    expect(providerCalls).toBe(0);
  });

  test("Maps structured authentication and trip failures without message matching", async () => {
    const unauthorized = await handleCreateOrder(
      request(validBody()),
      routeOptions({ establishIdentity: () => Promise.reject({ data: "UNAUTHORIZED" }) })
    );
    const missingTrip = await handleCreateOrder(
      request(validBody()),
      routeOptions({
        prepareCheckout: () => Promise.reject({ data: "Trip not found or inactive" }),
      })
    );
    const unavailableSeats = await handleCreateOrder(
      request(validBody()),
      routeOptions({
        prepareCheckout: () => Promise.reject({ data: "Only 1 seats available" }),
      })
    );

    expect(unauthorized.status).toBe(401);
    expect(missingTrip.status).toBe(404);
    expect(unavailableSeats.status).toBe(400);
  });

  test("Keeps an identity conflict distinct from transport failures", async () => {
    const response = await handleCreateOrder(
      request(validBody()),
      routeOptions({ establishIdentity: () => Promise.resolve({ status: "conflict" }) })
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Your account identity requires support review before checkout.",
    });
  });

  test("Rejects missing provider configuration without calling the provider", async () => {
    let providerCalls = 0;
    const response = await handleCreateOrder(
      request(validBody()),
      routeOptions({
        createProviderOrder: () => {
          providerCalls += 1;
          return Promise.reject(new Error("must not be called"));
        },
        getProviderConfig: () => null,
      })
    );

    expect(response.status).toBe(503);
    expect(providerCalls).toBe(0);
  });

  test("Creates no provider order when the payment mutation secret is missing", async () => {
    let providerCalls = 0;
    const response = await handleCreateOrder(
      request(validBody()),
      routeOptions({
        createProviderOrder: () => {
          providerCalls += 1;
          return Promise.reject(new Error("must not be called"));
        },
        getServerSecret: () => null,
      })
    );

    expect(response.status).toBe(503);
    expect(providerCalls).toBe(0);
  });

  test("Writes no booking when Cashfree fails, and logs nothing the customer sent", async () => {
    let bookingCalls = 0;
    const logs: string[] = [];
    const { deps } = routeOptions({
      createPendingBooking: () => {
        bookingCalls += 1;
        return Promise.resolve({ booking: { id: "booking_1", status: "pending" } });
      },
      createProviderOrder: () => Promise.reject(new Error(`refused ${customer.phoneNumber}`)),
    });
    const response = await handleCreateOrder(request(validBody()), {
      deps,
      logFailure: (message) => logs.push(message),
    });

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Payment gateway error. Please try again later.",
    });
    expect(bookingCalls).toBe(0);
    expect(logs).toEqual(["Create order error: provider_unavailable, Error"]);
  });

  test("Keeps a pending-booking mutation failure separate from provider failure", async () => {
    const response = await handleCreateOrder(
      request(validBody()),
      routeOptions({
        createPendingBooking: () => Promise.reject(new Error("Convex unavailable")),
      })
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Checkout is temporarily unavailable. Please try again later.",
    });
  });

  test("Refuses a cross-site browser request before any identity or provider work", async () => {
    let dependencyCalls = 0;
    const count = () => {
      dependencyCalls += 1;
      return Promise.reject(new Error("must not be called"));
    };
    const response = await handleCreateOrder(
      new Request("http://localhost/api/create-order", {
        body: JSON.stringify(validBody()),
        headers: { "content-type": "text/plain", origin: "https://attacker.example" },
        method: "POST",
      }),
      routeOptions({
        createPendingBooking: count,
        createProviderOrder: count,
        ensureProfile: count,
        establishIdentity: count,
        prepareCheckout: count,
      })
    );

    expect(response.status).toBe(403);
    expect(dependencyCalls).toBe(0);
  });
});
