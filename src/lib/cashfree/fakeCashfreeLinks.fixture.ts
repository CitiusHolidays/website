import { createHmac } from "node:crypto";
import type { JsonObject, JsonValue } from "../jsonValue";
import { CashfreeRequestError } from "./client";

/**
 * A pretend Cashfree for tests: payment links, their orders, payments and refunds, and signed
 * notifications, by the rules its saved docs give. It can lose a request, lose an answer, be busy,
 * and answer late. It keeps one link per link id and repeats its answer for a repeated key.
 */

const CLIENT_SECRET = "fake-client-secret";
export const FAKE_CASHFREE_SETTINGS = {
  CASHFREE_CLIENT_ID: "fake-client-id",
  CASHFREE_CLIENT_SECRET: CLIENT_SECRET,
  CASHFREE_ENVIRONMENT: "sandbox",
};

/** What goes wrong with the next request. "answer_lost" means that it was acted on. */
export type LinkFault = "answer_lost" | "busy" | "refused" | "request_lost";
export type FakeRefundStatus = "CANCELLED" | "PENDING" | "SUCCESS";

interface FakeRefund {
  amount: number;
  id: string;
  status: FakeRefundStatus;
}

export interface FakeLink {
  amount: number;
  body: JsonObject;
  cancelled: boolean;
  expiresAt: number;
  id: string;
  orderId: string;
  /** Set once the customer has paid. */
  paymentId?: string;
  refunds: FakeRefund[];
}

interface CashfreeInput {
  body?: JsonObject;
  idempotencyKey?: string;
  method: "GET" | "POST";
  path: string;
}

const refusal = (status: number, code: string) =>
  new CashfreeRequestError({ code, status, uncertain: status >= 500 });
const noAnswer = () => new CashfreeRequestError({ code: "network", uncertain: true });

export class FakeCashfreeLinks {
  readonly faults: LinkFault[] = [];
  readonly links = new Map<string, FakeLink>();
  readonly requests: CashfreeInput[] = [];
  /** Awaited around each answer, to let other requests run in between. */
  pause: () => Promise<void> = () => Promise.resolve();
  private readonly answers = new Map<string, { answer: JsonValue; body: string }>();
  private lastId = 5_114_910_000;

  readonly call = async (input: CashfreeInput): Promise<JsonValue> => {
    this.requests.push(input);
    const fault = this.faults.shift();
    await this.pause();
    if (fault === "request_lost") {
      throw noAnswer();
    }
    if (fault === "busy") {
      throw refusal(429, "rate_limited");
    }
    if (fault === "refused") {
      throw refusal(400, "request_invalid");
    }
    const answer = this.answer(input);
    await this.pause();
    if (fault === "answer_lost") {
      throw noAnswer();
    }
    return answer;
  };

  private nextId() {
    this.lastId += 1;
    return String(this.lastId);
  }

  link(id: string) {
    const link = this.links.get(id);
    if (!link) {
      throw refusal(404, "link_not_found");
    }
    return link;
  }

  status(link: FakeLink) {
    if (link.paymentId) {
      return "PAID";
    }
    if (link.cancelled) {
      return "CANCELLED";
    }
    return Date.now() >= link.expiresAt ? "EXPIRED" : "ACTIVE";
  }

  /** The links a customer could pay at this moment. */
  payable() {
    return [...this.links.values()].filter((link) => this.status(link) === "ACTIVE");
  }

  private answer({ body, idempotencyKey, method, path }: CashfreeInput): JsonValue {
    const [, kind, rawId = "", action] = path.split("/");
    const id = decodeURIComponent(rawId);
    if (kind === "orders" && action === "refunds") {
      const link = [...this.links.values()].find(({ orderId }) => orderId === id);
      return (link?.refunds ?? []).map((refund) => this.refundEntity(link, refund));
    }
    if (kind !== "links") {
      throw refusal(404, "not_found");
    }
    if (method === "POST" && !id) {
      return this.create(body ?? {}, idempotencyKey);
    }
    const link = this.link(id);
    if (action === "cancel") {
      if (this.status(link) !== "ACTIVE") {
        throw refusal(400, "link_not_active");
      }
      link.cancelled = true;
    }
    return this.entity(link);
  }

  private create(body: JsonObject, key: string | undefined) {
    const text = JSON.stringify(body);
    const earlier = key ? this.answers.get(key) : undefined;
    if (earlier) {
      if (earlier.body !== text) {
        throw refusal(422, "request_invalid");
      }
      return earlier.answer;
    }
    const id = String(body.link_id);
    if (this.links.has(id)) {
      throw refusal(409, "link_already_exists");
    }
    const link: FakeLink = {
      amount: Number(body.link_amount),
      body,
      cancelled: false,
      expiresAt: Date.parse(String(body.link_expiry_time)),
      id,
      orderId: `CFPay_${this.nextId()}`,
      refunds: [],
    };
    this.links.set(id, link);
    const answer = this.entity(link);
    if (key) {
      this.answers.set(key, { answer, body: text });
    }
    return answer;
  }

  private entity(link: FakeLink): JsonObject {
    return {
      link_amount: link.amount,
      link_amount_paid: link.paymentId ? link.amount : 0,
      link_currency: "INR",
      link_id: link.id,
      link_status: this.status(link),
      link_url: `https://payments-test.cashfree.com/links/${link.id}`,
    };
  }

  private refundEntity(link: FakeLink | undefined, refund: FakeRefund): JsonObject {
    return {
      cf_payment_id: link?.paymentId,
      cf_refund_id: refund.id,
      order_id: link?.orderId,
      refund_amount: refund.amount,
      refund_currency: "INR",
      refund_status: refund.status,
    };
  }

  /** The customer pays the page. One that is paid, cancelled or over takes no money. */
  pay(id: string) {
    const link = this.link(id);
    if (this.status(link) !== "ACTIVE") {
      throw new Error(`The fake link is ${this.status(link)}`);
    }
    link.paymentId = this.nextId();
  }

  refund(id: string, status: FakeRefundStatus, amount?: number) {
    const link = this.link(id);
    const refund = { amount: amount ?? link.amount, id: this.nextId(), status };
    link.refunds.push(refund);
    return refund;
  }

  private signed(event: JsonObject) {
    const body = JSON.stringify(event);
    const timestamp = String(Date.now());
    return new Request("https://citius.test/api/webhooks/cashfree", {
      body,
      headers: {
        "content-type": "application/json",
        "x-webhook-signature": createHmac("sha256", CLIENT_SECRET)
          .update(timestamp + body)
          .digest("base64"),
        "x-webhook-timestamp": timestamp,
      },
      method: "POST",
    });
  }

  /** The two notices of one payment: the payment's own, which names `currency`, and the link's. */
  paymentNotices(id: string, currency = "INR") {
    const link = this.link(id);
    const order = { order_amount: link.amount, order_currency: "INR", order_id: link.orderId };
    return [
      () =>
        this.signed({
          data: {
            order: { ...order, order_currency: currency, order_tags: { link_id: id } },
            payment: {
              cf_payment_id: link.paymentId,
              // The customer can be charged a fee on top.
              payment_amount: link.amount + 25,
              payment_status: "SUCCESS",
            },
          },
          type: "PAYMENT_SUCCESS_WEBHOOK",
        }),
      () =>
        this.signed({
          data: {
            ...this.entity(link),
            link_amount: link.amount.toFixed(2),
            order: {
              ...order,
              order_amount: link.amount.toFixed(2),
              transaction_status: "SUCCESS",
            },
          },
          type: "PAYMENT_LINK_EVENT",
        }),
    ];
  }

  refundNotice(id: string, refund: FakeRefund) {
    return this.signed({
      data: { refund: this.refundEntity(this.link(id), refund) },
      type: "REFUND_STATUS_WEBHOOK",
    });
  }

  /** The notice that a link was cancelled or ran out. */
  closingNotice(id: string) {
    return this.signed({ data: this.entity(this.link(id)), type: "PAYMENT_LINK_EVENT" });
  }
}
