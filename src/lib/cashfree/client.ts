import { isJsonObject, type JsonObject, type JsonValue } from "../jsonValue";
import { isRuntimeString } from "../runtimeValues";
import { parseCashfreeJson } from "./json";

/** Cashfree's Payment Gateway REST API. Server only: the secret must never reach a browser. */

export type CashfreeEnvironment = "sandbox" | "production";

export interface CashfreeConfig {
  clientId: string;
  clientSecret: string;
  environment: CashfreeEnvironment;
}

const API_VERSION = "2026-01-01";
const DEFAULT_TIMEOUT_MS = 15_000;
const BASE_URLS = {
  production: "https://api.cashfree.com/pg",
  sandbox: "https://sandbox.cashfree.com/pg",
} satisfies Record<CashfreeEnvironment, string>;
/** Cashfree's error codes are short identifiers. Anything else could be free text about a person. */
const ERROR_CODE = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * Null unless all three settings are usable. A misspelt environment never falls back to one. The
 * keys are trimmed: a line break pasted along with the secret is dropped from a request's headers
 * but would change every webhook signature, so payments would work and their notifications fail.
 */
export function readCashfreeConfig(env: NodeJS.ProcessEnv = process.env): CashfreeConfig | null {
  const clientId = env.CASHFREE_CLIENT_ID?.trim();
  const clientSecret = env.CASHFREE_CLIENT_SECRET?.trim();
  const environment = env.CASHFREE_ENVIRONMENT;
  if (!(clientId && clientSecret)) {
    return null;
  }
  return environment === "sandbox" || environment === "production"
    ? { clientId, clientSecret, environment }
    : null;
}

export class CashfreeNotConfiguredError extends Error {
  constructor() {
    super("Cashfree is not configured");
    this.name = "CashfreeNotConfiguredError";
  }
}

/**
 * A call Cashfree refused or never answered. It carries the code and status only: Cashfree's own
 * message can repeat the customer's phone or email.
 */
export class CashfreeRequestError extends Error {
  readonly code?: string;
  /** Absent when no answer arrived. */
  readonly status?: number;
  /** Cashfree may have acted on the request, so the caller must look before it tries again. */
  readonly uncertain: boolean;

  constructor(details: { code?: string; status?: number; uncertain: boolean }) {
    super(
      `Cashfree request failed (status ${details.status ?? "none"}, code ${details.code ?? "none"})`
    );
    this.name = "CashfreeRequestError";
    this.code = details.code;
    this.status = details.status;
    this.uncertain = details.uncertain;
  }
}

/** Null when the text is not JSON; a caught cause could quote what was sent or received. */
function readReply(text: string): { value: JsonValue } | null {
  try {
    return { value: parseCashfreeJson(text) };
  } catch {
    return null;
  }
}

function errorCode(text: string) {
  const body = readReply(text)?.value;
  const code = isJsonObject(body) ? body.code : undefined;
  return isRuntimeString(code) && ERROR_CODE.test(code) ? code : undefined;
}

/** Null when no complete answer arrived. */
async function send(fetchImpl: typeof fetch, url: string, init: RequestInit) {
  try {
    const response = await fetchImpl(url, init);
    return { ok: response.ok, status: response.status, text: await response.text() };
  } catch {
    return null;
  }
}

export async function cashfreeRequest(
  input: { method: "GET" | "POST"; path: string; body?: JsonObject; idempotencyKey?: string },
  options: { config?: CashfreeConfig; fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<JsonValue> {
  const config = options.config ?? readCashfreeConfig();
  if (!config) {
    throw new CashfreeNotConfiguredError();
  }
  const headers = new Headers({
    accept: "application/json",
    "x-api-version": API_VERSION,
    "x-client-id": config.clientId,
    "x-client-secret": config.clientSecret,
  });
  if (input.body) {
    headers.set("content-type", "application/json");
  }
  if (input.idempotencyKey) {
    headers.set("x-idempotency-key", input.idempotencyKey);
  }

  const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const reply = await send(
    options.fetchImpl ?? fetch,
    `${BASE_URLS[config.environment]}${input.path}`,
    {
      body: input.body ? JSON.stringify(input.body) : undefined,
      cache: "no-store",
      headers,
      method: input.method,
      // Custom headers follow a redirect to any host, and these carry the secret.
      redirect: "error",
      signal,
    }
  );
  if (!reply) {
    throw new CashfreeRequestError({
      code: signal.aborted ? "timeout" : "network",
      uncertain: true,
    });
  }
  const { ok, status, text } = reply;
  if (!ok) {
    throw new CashfreeRequestError({
      code: errorCode(text),
      status,
      uncertain: status >= 500 && input.method === "POST",
    });
  }
  const parsed = readReply(text);
  if (!parsed) {
    throw new CashfreeRequestError({ code: "unreadable_reply", status, uncertain: true });
  }
  return parsed.value;
}
