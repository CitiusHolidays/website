/**
 * Everything about Sent.dm that is decided outside this repository, read from the server's settings.
 * docs/CUSTOMER_PHONE_MESSAGES.md lists them, with the wording to have approved.
 */

type Settings = Record<string, string | undefined>;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A template by its id, or by the short name Sent calls a slug. */
export type SentTemplateReference = { id: string } | { slug: string };

/** One approved template per message, each in a setting of its own. */
const TEMPLATE_SETTINGS = {
  day_plan: "SENT_DAY_PLAN_TEMPLATE",
  phone_code: "SENT_PHONE_CODE_TEMPLATE",
  trip_invite: "SENT_TRIP_INVITE_TEMPLATE",
} as const;
export type PhoneTemplate = keyof typeof TEMPLATE_SETTINGS;

export interface SentSettings {
  apiKey: string;
  /** Sent checks the request and delivers nothing. */
  sandbox: boolean;
  /** The WhatsApp number messages leave from. Without it Sent uses the account's own. */
  senderNumber: string | null;
  template: SentTemplateReference;
}

const setting = (env: Settings, name: string) => env[name]?.trim() || null;

export const sentApiKey = (env: Settings = process.env) => setting(env, "SENT_DM_API_KEY");
export const sentWebhookSecret = (env: Settings = process.env) =>
  setting(env, "SENT_WEBHOOK_SECRET");

/**
 * Null until this message can be sent in full. The webhook secret counts: without it nobody would learn that
 * a message failed or that someone asked to stop.
 */
export function sentSettings(
  env: Settings = process.env,
  message: PhoneTemplate = "trip_invite"
): SentSettings | null {
  const apiKey = sentApiKey(env);
  const template = setting(env, TEMPLATE_SETTINGS[message]);
  if (!(apiKey && template && sentWebhookSecret(env))) {
    return null;
  }
  // Anything but "false" keeps messages in the sandbox, so a slip in this value cannot send one.
  const sandbox = setting(env, "SENT_SANDBOX");
  return {
    apiKey,
    sandbox: sandbox !== null && sandbox !== "false",
    senderNumber: setting(env, "SENT_WHATSAPP_SENDER"),
    template: UUID.test(template) ? { id: template } : { slug: template },
  };
}
